import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import * as channels from "@botbricks/channels";
import { canPlaceCall } from "@botbricks/core";
import { meterWorkflowRun } from "@botbricks/billing";
import {
  CONTACT_STEPS, StepError, dedupeKey, evalGroup, evalRules, latestScheduleSlot, matchTrigger, nextCallingWindowStart, nextStep, parseState,
  renderTemplate, resolveWhatsAppSender, retryAt, scheduleDedupeKey, validateDefinition, waitUntil,
  type Definition, type RunContext, type RunState, type Step, type StepOutcome, type WhatsAppSender, type WorkflowEvent,
} from "@botbricks/workflows";
import { mailerFromEnv, type Mailer } from "./mailer";
import { campaignEventData } from "./outbound";

/*
 * AI Workflows runner. Events (emitWorkflowEvent) and the cron tick (runWorkflowsTick) create runs; the tick executes due runs.
 *  - Idempotent: one run per (workflow, dedupe key); a finished step id is recorded in the same transaction as its database effects,
 *    so a step is never repeated. Steps that talk to the outside world (email, WhatsApp) are at-least-once: if the process dies
 *    after sending but before committing, the retry sends again.
 *  - Resumable: waits and retries park the run with next_run_at; a crashed worker's lease (locked_until) expires and another tick resumes it.
 *  - Gated: WORKFLOWS_ENABLED=on or products.launched for 'workflows', plus an unexpired 'workflows' entitlement for the tenant.
 */

type Env = Record<string, string | undefined>;
type Log = (o: Record<string, unknown>) => void;
export const RUN_LEASE_MINUTES = 5;
export const MAX_STEPS_PER_EXECUTION = 25;

/* ---------------- gating ---------------- */

/** Feature switch: env WORKFLOWS_ENABLED=on, or the products row for 'workflows' is launched. */
export async function workflowsFeatureOn(db: Pool | PoolClient, env: Env = process.env): Promise<boolean> {
  if ((env.WORKFLOWS_ENABLED ?? "").trim().toLowerCase() === "on") return true;
  return !!(await db.query("select 1 from products where slug='workflows' and launched")).rowCount;
}
const ENTITLED_SQL = (tenantCol: string, nowParam: string) => `exists (select 1 from entitlements e join products p on p.id=e.product_id and p.slug='workflows'
  join tenants t on t.id=e.tenant_id and t.status='active' where e.tenant_id=${tenantCol} and (e.expires_at is null or e.expires_at > ${nowParam}))`;
/** The tenant has an unexpired AI Workflows entitlement and is active. */
export async function workflowsEntitled(db: Pool | PoolClient, tenantId: string, now = new Date()): Promise<boolean> {
  return !!(await db.query(`select 1 where ${ENTITLED_SQL("$1::uuid", "$2")}`, [tenantId, now])).rowCount;
}

/* ---------------- context ---------------- */

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
async function contactFacts(db: Pool | PoolClient, tenantId: string, contactId: string): Promise<RunContext["contact"]> {
  const c = (await db.query(`select ct.id, ct.name, ct.phone, ct.tags, ct.list_id, ct.custom,
      (select count(*)::int from conversations x join contacts y on y.id=x.contact_id where x.tenant_id=ct.tenant_id and y.phone=ct.phone and x.status='no_answer') as no_answer_count
    from contacts ct where ct.id=$1 and ct.tenant_id=$2`, [contactId, tenantId])).rows[0];
  if (!c) return null;
  return { id: c.id, name: c.name, phone: c.phone, tags: c.tags ?? [], list_id: c.list_id, custom: c.custom ?? {}, no_answer_count: c.no_answer_count };
}

/** Everything conditions can see about a finished conversation (any channel), read fresh from the database. */
export async function conversationContext(db: Pool | PoolClient, tenantId: string, conversationId: string): Promise<RunContext | null> {
  const v = (await db.query(`select v.id, v.agent_id, v.campaign_id, v.channel, v.direction, v.status, v.outcome, v.sentiment, v.duration_sec, v.contact_id,
      e."values" as extracted, cc.attempts, c.name as campaign_name
    from conversations v left join extracted_results e on e.conversation_id=v.id left join campaign_contacts cc on cc.id=v.campaign_contact_id
    left join campaigns c on c.id=v.campaign_id where v.id=$1 and v.tenant_id=$2`, [conversationId, tenantId])).rows[0];
  if (!v) return null;
  return {
    eventType: "conversation.completed", conversationId: v.id, agentId: v.agent_id, campaignId: v.campaign_id, channel: v.channel, direction: v.direction,
    status: v.status, outcome: v.outcome, sentiment: num(v.sentiment), duration_sec: num(v.duration_sec), extracted: v.extracted ?? {},
    contact: v.contact_id ? await contactFacts(db, tenantId, v.contact_id) : null, call: { attempt: num(v.attempts) },
    campaign: v.campaign_id ? { id: v.campaign_id, name: v.campaign_name } : null,
  };
}

interface RunRow { id: string; tenant_id: string; workflow_id: string; version: number; trigger_type: string | null; context: RunContext; contact_id: string | null; conversation_id: string | null }
/** Refresh the run's context before each step (tags, fields and call results may have changed during a wait). */
async function loadRunContext(db: Pool | PoolClient, run: RunRow): Promise<RunContext> {
  if (run.conversation_id) { const c = await conversationContext(db, run.tenant_id, run.conversation_id); if (c) return c; }
  const base: RunContext = { ...(run.context ?? { eventType: run.trigger_type ?? "manual" }) };
  if (run.contact_id) base.contact = await contactFacts(db, run.tenant_id, run.contact_id);
  return base;
}

/* ---------------- creating runs ---------------- */

interface Published { id: string; name: string; version: number; definition: Definition; trigger_cursor: Date | null }
async function publishedWorkflows(db: Pool | PoolClient, where: string, params: unknown[], log: Log): Promise<(Published & { tenant_id: string })[]> {
  const rows = (await db.query(`select w.id, w.tenant_id, w.name, w.current_version as version, w.trigger_cursor, v.definition
    from workflows w join workflow_versions v on v.workflow_id=w.id and v.version=w.current_version where w.enabled and ${where}`, params)).rows;
  const out: (Published & { tenant_id: string })[] = [];
  for (const r of rows) {
    const d = validateDefinition(r.definition);
    if (!d.ok) { log({ level: "warn", msg: "workflow definition invalid; skipped", workflow_id: r.id, errors: d.errors }); continue; }
    out.push({ ...r, definition: d.definition });
  }
  return out;
}

interface NewRun { tenantId: string; workflowId: string; version: number; triggerType: string; dedupeKey: string; context: RunContext; contactId?: string | null; conversationId?: string | null; startedBy?: string | null; note: string }
/** Insert a run (and its first log line) unless one already exists for this workflow + dedupe key. Returns the new run id or null. */
async function insertRun(db: Pool | PoolClient, r: NewRun, now: Date): Promise<string | null> {
  const res = await db.query(`with ins as (
      insert into workflow_runs(tenant_id,workflow_id,version,status,trigger_type,dedupe_key,context,contact_id,conversation_id,next_run_at,state,started_by)
      values ($1,$2,$3,'pending',$4,$5,$6,$7,$8,$9,'{}',$10) on conflict (workflow_id, dedupe_key) where dedupe_key is not null do nothing returning id, tenant_id)
    insert into workflow_run_steps(tenant_id,run_id,step_id,step_type,status,message,created_at)
      select tenant_id, id, 'trigger', 'trigger', 'done', $11, $9 from ins returning run_id`,
    [r.tenantId, r.workflowId, r.version, r.triggerType, r.dedupeKey, JSON.stringify(r.context), r.contactId ?? null, r.conversationId ?? null, now, r.startedBy ?? null, r.note]);
  return res.rows[0]?.run_id ?? null;
}

export interface EmitOpts { now?: Date; env?: Env; log?: Log; /** internal: feature + entitlement already checked */ gated?: boolean }
/**
 * PUBLIC EVENT API. Start every matching workflow for an event. Safe to call more than once for the same event (one run per
 * workflow + `type:subjectId`). Cheap no-op when workflows are off or the tenant is not entitled. Never call it inside a
 * transaction you might roll back after it returns (runs are committed on the pool).
 */
export async function emitWorkflowEvent(pool: Pool, e: WorkflowEvent, o: EmitOpts = {}): Promise<{ runs: string[] }> {
  const now = o.now ?? e.occurredAt ?? new Date(), log = o.log ?? (() => {});
  if (!o.gated && (!(await workflowsFeatureOn(pool, o.env)) || !(await workflowsEntitled(pool, e.tenantId, now)))) return { runs: [] };
  const wfs = await publishedWorkflows(pool, "w.tenant_id=$1 and w.trigger_type=$2", [e.tenantId, e.type], log);
  const runs: string[] = [];
  for (const w of wfs) {
    if (!matchTrigger(w.definition.trigger, e) || !evalGroup(e.context, w.definition.conditions)) continue;
    const id = await insertRun(pool, { tenantId: e.tenantId, workflowId: w.id, version: w.version, triggerType: e.type, dedupeKey: dedupeKey(e.type, e.subjectId),
      context: e.context, contactId: e.context.contact?.id ?? null, conversationId: e.context.conversationId ?? null, note: `Started by ${e.type.replace(".", " ")}` }, now);
    if (id) runs.push(id);
  }
  return { runs };
}

/** conversation.completed for any channel whose conversation lives in `conversations` (voice today; WhatsApp uses the same call). */
/** Feature on, tenant entitled, and at least one enabled workflow listens for this event type (skips loading context otherwise). */
async function anyListener(pool: Pool, tenantId: string, type: string, o: EmitOpts): Promise<boolean> {
  if (!(await workflowsFeatureOn(pool, o.env)) || !(await workflowsEntitled(pool, tenantId, o.now ?? new Date()))) return false;
  return !!(await pool.query("select 1 from workflows where tenant_id=$1 and enabled and trigger_type=$2 limit 1", [tenantId, type])).rowCount;
}
export async function emitConversationCompleted(pool: Pool, tenantId: string, conversationId: string, o: EmitOpts = {}) {
  if (!(await anyListener(pool, tenantId, "conversation.completed", o))) return { runs: [] };
  const context = await conversationContext(pool, tenantId, conversationId);
  if (!context) return { runs: [] };
  return emitWorkflowEvent(pool, { tenantId, type: "conversation.completed", subjectId: conversationId, context }, { ...o, gated: true });
}
export async function emitCampaignCompleted(pool: Pool, tenantId: string, campaignId: string, o: EmitOpts = {}) {
  if (!(await anyListener(pool, tenantId, "campaign.completed", o))) return { runs: [] };
  const d = await campaignEventData(pool, tenantId, campaignId);
  const context: RunContext = { eventType: "campaign.completed", campaignId, agentId: (d.agent_id as string | null) ?? null,
    campaign: { id: campaignId, name: (d.name as string | null) ?? null, calls_placed: Number(d.calls_placed ?? 0), calls_answered: Number(d.calls_answered ?? 0) } };
  return emitWorkflowEvent(pool, { tenantId, type: "campaign.completed", subjectId: campaignId, context }, { ...o, gated: true });
}
/** For hook points (post-call, tick): workflow problems are logged and never break the caller. */
export async function safeEmit(fn: () => Promise<unknown>, log: Log = o => console.error(JSON.stringify(o))): Promise<void> {
  try { await fn(); } catch (e) { log({ level: "error", msg: "workflow event emit failed", err: (e as Error).message }); }
}

/** Schedule triggers: one run per due slot (IST), only for slots after the workflow was switched on. */
export async function enqueueScheduledRuns(pool: Pool, now = new Date(), log: Log = () => {}): Promise<number> {
  let n = 0;
  for (const w of await publishedWorkflows(pool, `w.trigger_type='schedule' and ${ENTITLED_SQL("w.tenant_id", "$1")}`, [now], log)) {
    const slot = latestScheduleSlot(w.definition.trigger, now);
    if (!slot || (w.trigger_cursor && slot.getTime() < new Date(w.trigger_cursor).getTime())) continue;
    if (now.getTime() - slot.getTime() > 26 * 3600000) continue; // tick was down for over a day: skip stale slots rather than burst
    const context: RunContext = { eventType: "schedule" };
    if (await insertRun(pool, { tenantId: w.tenant_id, workflowId: w.id, version: w.version, triggerType: "schedule", dedupeKey: scheduleDedupeKey(slot), context, note: "Started by schedule" }, now)) n++;
  }
  return n;
}

/** contact.added: poll contacts created in the watched lists since the workflow's cursor (no hook needed in every import path). */
export async function enqueueContactAddedRuns(pool: Pool, now = new Date(), log: Log = () => {}, batch = 500): Promise<number> {
  let n = 0;
  for (const w of await publishedWorkflows(pool, `w.trigger_type='contact.added' and ${ENTITLED_SQL("w.tenant_id", "$1")}`, [now], log)) {
    if (w.definition.trigger.type !== "contact.added") continue;
    if (!w.trigger_cursor) { await pool.query("update workflows set trigger_cursor=$2 where id=$1 and trigger_cursor is null", [w.id, now]); continue; }
    const rows = (await pool.query(`select id, created_at from contacts where tenant_id=$1 and list_id = any($2::uuid[]) and created_at > $3 and created_at <= $4
      order by created_at, id limit $5`, [w.tenant_id, w.definition.trigger.listIds, w.trigger_cursor, now, batch])).rows;
    for (const r of rows) {
      const contact = await contactFacts(pool, w.tenant_id, r.id);
      const context: RunContext = { eventType: "contact.added", contact };
      if (!matchTrigger(w.definition.trigger, { type: "contact.added", context }) || !evalGroup(context, w.definition.conditions)) continue;
      if (await insertRun(pool, { tenantId: w.tenant_id, workflowId: w.id, version: w.version, triggerType: "contact.added", dedupeKey: dedupeKey("contact.added", r.id), context, contactId: r.id, note: "Started by a new contact" }, now)) n++;
    }
    if (rows.length) await pool.query("update workflows set trigger_cursor=greatest(trigger_cursor,$2) where id=$1", [w.id, rows[rows.length - 1].created_at]);
  }
  return n;
}

/** Errors whose message is safe to show to the user (bad input, not on the plan). */
export class WorkflowInputError extends Error { constructor(m: string) { super(m); this.name = "WorkflowInputError"; } }

/** "Run now" for a manual-trigger workflow, optionally for one contact. Returns the run id. Throws Error with a user-safe message. */
export async function startManualRun(pool: Pool, o: { tenantId: string; workflowId: string; actorId: string; contactId?: string | null; now?: Date; env?: Env }): Promise<string> {
  const now = o.now ?? new Date();
  if (!(await workflowsFeatureOn(pool, o.env)) || !(await workflowsEntitled(pool, o.tenantId, now))) throw new WorkflowInputError("AI Workflows is not active on your plan.");
  const w = (await publishedWorkflows(pool, "w.tenant_id=$1 and w.id=$2", [o.tenantId, o.workflowId], () => {}))[0];
  if (!w) throw new WorkflowInputError("Publish and switch on this workflow before running it.");
  if (w.definition.trigger.type !== "manual") throw new WorkflowInputError("Only workflows that start \"When I run it\" can be run by hand.");
  const contact = o.contactId ? await contactFacts(pool, o.tenantId, o.contactId) : null;
  if (o.contactId && !contact) throw new WorkflowInputError("That contact was not found.");
  const context: RunContext = { eventType: "manual", contact };
  if (!evalGroup(context, w.definition.conditions)) throw new WorkflowInputError("The workflow's conditions are not met for this contact.");
  const id = await insertRun(pool, { tenantId: o.tenantId, workflowId: w.id, version: w.version, triggerType: "manual", dedupeKey: `manual:${randomUUID()}`, context, contactId: contact?.id ?? null, startedBy: o.actorId, note: "Started by hand" }, now);
  return id!;
}

/* ---------------- executing runs ---------------- */

export interface RunnerDeps { mailer: Mailer; whatsapp: WhatsAppSender; now?: Date; log?: Log; env?: Env }
/** Production dependencies: SMTP/console mailer, and WhatsApp through @botbricks/channels when it exports sendWhatsAppTemplate. */
export function workflowDepsFromEnv(env: Env = process.env, db?: Pool | PoolClient): Pick<RunnerDeps, "mailer" | "whatsapp"> {
  return { mailer: mailerFromEnv(env), whatsapp: db ? workflowWhatsAppSender(db, env) : resolveWhatsAppSender({}, env) };
}

/**
 * Adapts @botbricks/channels' `sendWhatsAppTemplate(db, { tenantId, to, templateName, language, variables: string[] })` to the
 * workflow sender. Workflow variables are keyed "1", "2", ... and become a positional list. A tenant with no WhatsApp number
 * connected gets "recorded" (not metered) instead of a failed run; every other rule error (DNC, unapproved template) fails the step.
 * WORKFLOWS_WHATSAPP=mock keeps the recording sender.
 */
export function workflowWhatsAppSender(db: Pool | PoolClient, env: Env = process.env): WhatsAppSender {
  const mock = resolveWhatsAppSender({}, env);
  if ((env.WORKFLOWS_WHATSAPP ?? "auto").toLowerCase() === "mock") return mock;
  return {
    kind: "live",
    async send(m) {
      const variables = Object.keys(m.variables ?? {}).filter(k => /^\d+$/.test(k)).sort((a, b) => Number(a) - Number(b)).map(k => m.variables[k] ?? "");
      try {
        const r = await channels.sendWhatsAppTemplate(db, { tenantId: m.tenantId, to: m.to, templateName: m.templateName, language: m.language, variables });
        return { status: "sent", messageId: r.messageId };
      } catch (e) {
        if (e instanceof channels.WhatsAppRuleError && e.code === "no_channel") return mock.send(m);
        throw e;
      }
    },
  };
}

interface LeasedRun extends RunRow { name: string; enabled: boolean; definition: unknown; state: unknown; status: string }

async function logStep(c: Pool | PoolClient, run: { id: string; tenant_id: string }, step: { id: string; type: string }, status: string, attempt: number, message: string, detail: Record<string, unknown> = {}, at = new Date()) {
  await c.query("insert into workflow_run_steps(tenant_id,run_id,step_id,step_type,status,attempt,message,detail,created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
    [run.tenant_id, run.id, step.id, step.type, status, attempt, message.slice(0, 500), JSON.stringify(detail), at]);
}
async function saveRun(c: PoolClient, id: string, state: RunState, p: { status: string; nextRunAt?: Date | null; lastError?: string | null; finished?: Date | null }, now: Date) {
  await c.query(`update workflow_runs set state=$2, status=$3, next_run_at=$4, last_error=$5, finished_at=$6, locked_until=case when $3='running' then locked_until else null end, updated_at=$7 where id=$1`,
    [id, JSON.stringify(state), p.status, p.nextRunAt ?? null, p.lastError ?? null, p.finished ?? null, now]);
}
/** Finish a run and meter its sends (same transaction, idempotent per run). */
async function finishRun(c: PoolClient, run: { id: string; tenant_id: string }, state: RunState, status: "completed" | "failed" | "cancelled", message: string, now: Date) {
  await saveRun(c, run.id, state, { status, finished: now, lastError: status === "completed" ? null : message }, now);
  await logStep(c, run, { id: "run", type: "run" }, status === "completed" ? "done" : status, 1, message, {}, now);
  const billable = Object.values(state.outputs).filter(o => o.billable);
  await meterWorkflowRun(c, { tenantId: run.tenant_id, runId: run.id, sends: billable.length, whatsappSends: billable.filter(o => o.channel === "whatsapp").length });
}

async function tx<T>(pool: Pool, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try { await c.query("begin"); const r = await fn(c); await c.query("commit"); return r; }
  catch (e) { await c.query("rollback").catch(() => {}); throw e; }
  finally { c.release(); }
}

/** Execute one leased run until it waits, finishes or fails. */
export async function executeRun(pool: Pool, runId: string, deps: RunnerDeps): Promise<"completed" | "failed" | "cancelled" | "waiting" | "lost"> {
  const now = deps.now ?? new Date(), log = deps.log ?? (() => {});
  const run = (await pool.query(`select r.*, w.name, w.enabled, v.definition from workflow_runs r join workflows w on w.id=r.workflow_id and w.tenant_id=r.tenant_id
    join workflow_versions v on v.workflow_id=r.workflow_id and v.version=r.version where r.id=$1`, [runId])).rows[0] as LeasedRun | undefined;
  if (!run || run.status !== "running") return "lost";
  const end = (status: "completed" | "failed" | "cancelled", message: string) => tx(pool, async c => { await finishRun(c, run, parseState(run.state), status, message, now); return status; });
  if (!run.enabled) return end("cancelled", "The workflow was switched off, so this run stopped.");
  if (!(await workflowsEntitled(pool, run.tenant_id, now))) return end("cancelled", "AI Workflows is not active on this plan, so this run stopped.");
  const v = validateDefinition(run.definition);
  if (!v.ok) return end("failed", `The workflow definition is invalid: ${v.errors.join("; ")}`);
  const def = v.definition;

  for (let i = 0; i < MAX_STEPS_PER_EXECUTION; i++) {
    const ctx = await loadRunContext(pool, run);
    type R = { result: "continue" | "stop"; status?: "completed" | "failed" | "cancelled" | "waiting" | "lost" };
    const r: R = await tx(pool, async c => {
      const cur = (await c.query("select state, status from workflow_runs where id=$1 for update", [run.id])).rows[0];
      if (!cur || cur.status !== "running") return { result: "stop", status: "lost" };
      const state = parseState(cur.state);
      const step = nextStep(def.steps, state);
      if (!step) { await finishRun(c, run, state, "completed", "All steps finished.", now); return { result: "stop", status: "completed" }; }
      const attempt = (state.attempts[step.id] ?? 0) + 1;
      await c.query("savepoint step");
      let out: StepOutcome;
      try { out = await runStep(c, step, ctx, run, state, deps, now); await c.query("release savepoint step"); }
      catch (err) {
        await c.query("rollback to savepoint step");
        out = err instanceof StepError ? (err.kind === "skip" ? { kind: "skip", message: err.message } : { kind: err.kind, message: err.message }) : { kind: "retry", message: `Temporary problem: ${String((err as Error).message ?? err).slice(0, 200)}` };
        if (!(err instanceof StepError)) log({ level: "warn", msg: "workflow step error", run_id: run.id, step_id: step.id, err: (err as Error).message });
      }
      switch (out.kind) {
        case "done": case "skip":
          state.done.push(step.id);
          if (out.kind === "done" && out.choice) state.choices[step.id] = out.choice;
          if (out.kind === "done") state.outputs[step.id] = { ...(out.output ?? {}), billable: !!out.billable };
          await saveRun(c, run.id, state, { status: "running" }, now);
          await logStep(c, run, step, out.kind === "done" ? "done" : "skipped", attempt, out.message, out.kind === "done" ? (out.output ?? {}) : {}, now);
          return { result: "continue" };
        case "wait":
          await saveRun(c, run.id, state, { status: "waiting", nextRunAt: out.until }, now);
          await logStep(c, run, step, "waiting", attempt, out.message, { until: out.until.toISOString() }, now);
          return { result: "stop", status: "waiting" };
        case "retry": {
          state.attempts[step.id] = attempt;
          const at = retryAt(attempt, now);
          if (!at) { await logStep(c, run, step, "failed", attempt, out.message, {}, now); await finishRun(c, run, state, "failed", `Gave up on "${step.id}" after ${attempt} tries: ${out.message}`, now); return { result: "stop", status: "failed" }; }
          await saveRun(c, run.id, state, { status: "waiting", nextRunAt: at, lastError: out.message }, now);
          await logStep(c, run, step, "retry", attempt, out.message, { retry_at: at.toISOString() }, now);
          return { result: "stop", status: "waiting" };
        }
        case "fail":
          state.attempts[step.id] = attempt;
          await logStep(c, run, step, "failed", attempt, out.message, {}, now);
          await finishRun(c, run, state, "failed", out.message, now);
          return { result: "stop", status: "failed" };
      }
      return { result: "stop", status: "lost" };
    });
    if (r.result === "stop") return r.status ?? "lost";
  }
  // Long chain of instant steps: yield the lease and continue on the next tick.
  await pool.query("update workflow_runs set status='waiting', next_run_at=$2, locked_until=null, updated_at=$2 where id=$1 and status='running'", [run.id, now]);
  return "waiting";
}

const isDnc = async (c: PoolClient, tenantId: string, phone: string) =>
  !!(await c.query("select 1 from dnc_entries where (tenant_id=$1 or tenant_id is null) and phone=$2 limit 1", [tenantId, phone])).rowCount;

/** One step. Database effects use `c` (the run's transaction); throw StepError for deliberate skip / fail / retry. */
async function runStep(c: PoolClient, step: Step, ctx: RunContext, run: LeasedRun, state: RunState, deps: RunnerDeps, now: Date): Promise<StepOutcome> {
  const contact = ctx.contact;
  if (CONTACT_STEPS.includes(step.type) && !contact?.id) return { kind: "skip", message: "There is no contact in this run (it may have been deleted)." };
  switch (step.type) {
    case "wait": {
      const until = state.waits[step.id] ? new Date(state.waits[step.id]!) : waitUntil(step, now);
      state.waits[step.id] = until.toISOString();
      return now.getTime() >= until.getTime() ? { kind: "done", message: "Wait finished." } : { kind: "wait", until, message: `Waiting until ${until.toISOString()}` };
    }
    case "branch": {
      const ok = evalRules(ctx, step.rules, step.match);
      return { kind: "done", choice: ok ? "then" : "else", message: ok ? "Conditions met: taking the \"then\" path." : "Conditions not met: taking the \"otherwise\" path." };
    }
    case "call": return startCallStep(c, step.agentId, run, contact!, now);
    case "whatsapp": {
      if (await isDnc(c, run.tenant_id, contact!.phone!)) return { kind: "skip", message: "The number is on a do-not-contact list, so no WhatsApp was sent." };
      const variables = Object.fromEntries(Object.entries(step.variables).map(([k, v]) => [k, renderTemplate(v, ctx)]));
      const r = await deps.whatsapp.send({ tenantId: run.tenant_id, to: contact!.phone!, templateName: step.templateName, language: step.language, variables });
      return r.status === "sent"
        ? { kind: "done", billable: true, message: `WhatsApp template ${step.templateName} sent.`, output: { message_id: r.messageId ?? null, channel: "whatsapp" } }
        : { kind: "done", billable: false, message: r.note ?? "WhatsApp message recorded (not sent).", output: { recorded: true, template: step.templateName, variables } };
    }
    case "webhook": {
      const w = (await c.query("select id, enabled from webhooks where id=$1 and tenant_id=$2", [step.webhookId, run.tenant_id])).rows[0];
      if (!w) throw new StepError("fail", "The webhook this step sends to was deleted. Pick another one and publish again.");
      if (!w.enabled) throw new StepError("fail", "The webhook this step sends to is switched off.");
      const eventId = `${run.id}:${step.id}`;
      const payload = { id: `workflow.step:${eventId}`, type: "workflow.step", created_at: now.toISOString(), tenant_id: run.tenant_id,
        data: { workflow: { id: run.workflow_id, name: run.name, version: run.version }, run_id: run.id, step_id: step.id, trigger: run.trigger_type,
          conversation_id: ctx.conversationId ?? null, agent_id: ctx.agentId ?? null, campaign_id: ctx.campaignId ?? null, status: ctx.status ?? null, outcome: ctx.outcome ?? null,
          sentiment: ctx.sentiment ?? null, duration_sec: ctx.duration_sec ?? null, extracted: ctx.extracted ?? {},
          contact: contact ? { id: contact.id, name: contact.name, phone: contact.phone, tags: contact.tags } : null, review: ctx.review ?? null } };
      // Reuses the signed, SSRF-guarded, retried delivery queue (deliverDueWebhooks); unique per (webhook, event, event id).
      await c.query(`insert into webhook_deliveries(tenant_id,webhook_id,event,event_id,payload,next_attempt_at) values ($1,$2,'workflow.step',$3,$4,$5)
        on conflict (webhook_id, event, event_id) do nothing`, [run.tenant_id, w.id, eventId, JSON.stringify(payload), now]);
      return { kind: "done", billable: true, message: "Queued for your webhook (signed, retried on failure).", output: { delivery_event_id: eventId } };
    }
    case "email": {
      const roleCond = step.to === "admins" ? "m.role='tenant_admin'" : step.to === "managers" ? "m.role in ('tenant_admin','agent_manager')" : step.to === "everyone" ? "true" : "m.user_id = any($2::uuid[])";
      const to = (await c.query(`select distinct p.email from memberships m join profiles p on p.user_id=m.user_id where m.tenant_id=$1 and p.email is not null and ${roleCond}`,
        step.to === "users" ? [run.tenant_id, step.userIds] : [run.tenant_id])).rows.map(r => r.email as string);
      if (!to.length) return { kind: "skip", message: "Nobody to email: no team member with an email address matches." };
      await deps.mailer.send({ to, subject: renderTemplate(step.subject, ctx).slice(0, 200), text: `${renderTemplate(step.message, ctx)}\n\nSent by the "${run.name}" workflow in BotBricks.` });
      return { kind: "done", billable: true, message: `Emailed ${to.length} team member${to.length === 1 ? "" : "s"}.`, output: { recipients: to.length } };
    }
    case "tag": {
      if (step.action === "add") await c.query("update contacts set tags=(select array(select distinct x from unnest(tags || array[$3]::text[]) x)) where id=$1 and tenant_id=$2", [contact!.id, run.tenant_id, step.tag]);
      else await c.query("update contacts set tags=array_remove(tags,$3) where id=$1 and tenant_id=$2", [contact!.id, run.tenant_id, step.tag]);
      return { kind: "done", message: step.action === "add" ? `Tagged "${step.tag}".` : `Removed tag "${step.tag}".` };
    }
    case "move_list": {
      const list = (await c.query("select id from contact_lists where id=$1 and tenant_id=$2", [step.listId, run.tenant_id])).rows[0];
      if (!list) throw new StepError("fail", "The list this step moves contacts to was deleted.");
      if (contact!.list_id === step.listId) return { kind: "skip", message: "The contact is already in that list." };
      if ((await c.query("select 1 from contacts where list_id=$1 and phone=$2", [step.listId, contact!.phone])).rowCount) return { kind: "skip", message: "That list already has this phone number." };
      await c.query("update contacts set list_id=$3 where id=$1 and tenant_id=$2", [contact!.id, run.tenant_id, step.listId]);
      return { kind: "done", message: "Moved the contact to the list.", output: { from_list: contact!.list_id, to_list: step.listId } };
    }
    case "mark_result": {
      if (!run.conversation_id) return { kind: "skip", message: "This run did not start from a conversation, so there is no result to mark." };
      if (step.assignTo && !(await c.query("select 1 from memberships where tenant_id=$1 and user_id=$2", [run.tenant_id, step.assignTo])).rowCount)
        throw new StepError("fail", "The person to assign is no longer on your team.");
      const r = await c.query("update extracted_results set actioned=$3, assigned_to=coalesce($4, assigned_to) where conversation_id=$1 and tenant_id=$2", [run.conversation_id, run.tenant_id, step.actioned, step.assignTo]);
      return r.rowCount ? { kind: "done", message: step.actioned ? "Result marked actioned." : "Result marked not actioned." } : { kind: "skip", message: "The conversation has no saved result." };
    }
  }
}

/**
 * Call step = a one-contact campaign (exactly like an on-demand call), so the dispatcher applies DNC, the 9 am to 9 pm IST window,
 * the wallet floor and entitlement expiry again at dial time. Checked here too so the run log says why a call did not happen:
 * DNC => skipped; outside the window => the run waits for 9 am IST; wallet too low => retried with backoff; agent/plan problems => failed.
 */
async function startCallStep(c: PoolClient, agentId: string, run: LeasedRun, contact: NonNullable<RunContext["contact"]>, now: Date): Promise<StepOutcome> {
  if (await isDnc(c, run.tenant_id, contact.phone!)) return { kind: "skip", message: "The number is on a do-not-contact list, so it was not called." };
  const agent = (await c.query(`select a.id, a.status, coalesce(a.live_version, a.current_version) as current_version, a.product_id, exists (select 1 from agent_versions v where v.agent_id=a.id and v.version=coalesce(a.live_version, a.current_version)) as has_version
    from agents a join products p on p.id=a.product_id and p.slug='calling' where a.id=$1 and a.tenant_id=$2`, [agentId, run.tenant_id])).rows[0];
  if (!agent) throw new StepError("fail", "The calling agent for this step was deleted. Pick another agent and publish again.");
  if (!["active", "draft"].includes(agent.status)) throw new StepError("fail", "The calling agent is paused or archived.");
  if (!agent.has_version) throw new StepError("fail", "The calling agent has no saved version yet.");
  const ent = (await c.query("select expires_at from entitlements where tenant_id=$1 and product_id=$2", [run.tenant_id, agent.product_id])).rows[0];
  if (!ent || (ent.expires_at && new Date(ent.expires_at) <= now)) throw new StepError("fail", "Your calling plan has expired, so the call was not placed.");
  const w = (await c.query("select balance_paise, credit_limit_paise from wallets where tenant_id=$1", [run.tenant_id])).rows[0];
  if (!canPlaceCall({ balancePaise: Number(w?.balance_paise ?? 0), creditLimitPaise: Number(w?.credit_limit_paise ?? 0) })) return { kind: "retry", message: "The wallet balance is too low to place a call (minimum ₹5). Will try again." };
  const open = nextCallingWindowStart(now);
  if (open.getTime() > now.getTime()) return { kind: "wait", until: open, message: "Outside the 9 am to 9 pm IST calling window: waiting until it opens." };

  const list = (await c.query("select branch_id from contact_lists where id=$1", [contact.list_id])).rows[0];
  const camp = (await c.query(`insert into campaigns(tenant_id,agent_id,agent_version,list_id,branch_id,name,status,days,max_attempts,concurrency)
    values ($1,$2,$3,$4,$5,$6,'running','{0,1,2,3,4,5,6}',1,1) returning id`,
    [run.tenant_id, agent.id, agent.current_version, contact.list_id, list?.branch_id ?? null, `Workflow: ${run.name} → ${contact.name ?? contact.phone}`.slice(0, 120)])).rows[0].id as string;
  await c.query("insert into campaign_contacts(tenant_id,campaign_id,contact_id) values ($1,$2,$3)", [run.tenant_id, camp, contact.id]);
  await c.query("insert into audit_logs(tenant_id,actor_id,action,target_type,target_id,meta) values ($1,null,'workflow.call_started','campaign',$2,$3)",
    [run.tenant_id, camp, JSON.stringify({ workflow_id: run.workflow_id, run_id: run.id, agent_version: agent.current_version })]);
  return { kind: "done", message: "Call queued; it dials on the next dispatcher tick.", output: { campaign_id: camp } };
}

export interface WorkflowTickResult { scheduled: number; contactRuns: number; executed: number; completed: number; failed: number; waiting: number }
/**
 * Lease due runs (pending/waiting whose time has come, or running with an expired lease) with FOR UPDATE SKIP LOCKED and execute them.
 * Safe to run concurrently from several ticks/workers.
 */
export async function runDueWorkflowRuns(pool: Pool, deps: RunnerDeps & { limit?: number }): Promise<Pick<WorkflowTickResult, "executed" | "completed" | "failed" | "waiting">> {
  const now = deps.now ?? new Date(), log = deps.log ?? (() => {});
  const res = { executed: 0, completed: 0, failed: 0, waiting: 0 };
  const ids = await tx(pool, async c => {
    const rows = (await c.query(`select id from workflow_runs where ((status in ('pending','waiting') and next_run_at <= $1) or (status='running' and locked_until < $1))
      order by next_run_at nulls first limit $2 for update skip locked`, [now, deps.limit ?? 50])).rows.map(r => r.id as string);
    if (rows.length) await c.query("update workflow_runs set status='running', locked_until=$2, attempts=attempts+1, started_at=coalesce(started_at,$3), updated_at=$3 where id = any($1)",
      [rows, new Date(now.getTime() + RUN_LEASE_MINUTES * 60000), now]);
    return rows;
  });
  for (const id of ids) {
    res.executed++;
    try {
      const s = await executeRun(pool, id, deps);
      if (s === "completed") res.completed++; else if (s === "failed") res.failed++; else if (s === "waiting") res.waiting++;
    } catch (e) {
      log({ level: "error", msg: "workflow run crashed; will resume", run_id: id, err: (e as Error).message });
      await pool.query("update workflow_runs set status='waiting', next_run_at=$2, locked_until=null, last_error=$3, updated_at=$4 where id=$1 and status='running'",
        [id, new Date(now.getTime() + 60000), String((e as Error).message).slice(0, 300), now]).catch(() => {});
    }
  }
  return res;
}

/** Called from runTick. Does nothing (one cheap query) while workflows are switched off. */
export async function runWorkflowsTick(pool: Pool, o: { now?: Date; log?: Log; env?: Env; deps?: Partial<RunnerDeps>; limit?: number } = {}): Promise<WorkflowTickResult> {
  const now = o.now ?? new Date(), log = o.log ?? (() => {});
  const zero = { scheduled: 0, contactRuns: 0, executed: 0, completed: 0, failed: 0, waiting: 0 };
  if (!(await workflowsFeatureOn(pool, o.env))) return zero;
  const scheduled = await enqueueScheduledRuns(pool, now, log);
  const contactRuns = await enqueueContactAddedRuns(pool, now, log);
  const base = { ...workflowDepsFromEnv(o.env, pool), ...o.deps };
  const r = await runDueWorkflowRuns(pool, { ...base, now, log, limit: o.limit } as RunnerDeps & { limit?: number });
  return { scheduled, contactRuns, ...r };
}
