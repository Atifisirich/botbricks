import { workflowsEntitled, workflowsFeatureOn, conversationContext, startManualRun } from "@botbricks/jobs";
import {
  dryRun, istMidnight, templateByKey, validateDefinition, allSteps, type DryRunResult, type Names, type RunContext,
} from "@botbricks/workflows";
import { UserError, assertWrite, audit, isUuid, tx, type Ctx, type Db, type Q } from "../campaigns/common";
import { isRestricted } from "../auth/branch";

/* ---------- access ---------- */

export interface WorkflowsAccess { featureOn: boolean; entitled: boolean }
/** Product gate: products.launched for 'workflows' OR WORKFLOWS_ENABLED=on; plus an unexpired 'workflows' entitlement. */
export async function workflowsAccess(db: Db, tenantId: string, now = new Date()): Promise<WorkflowsAccess> {
  const featureOn = await workflowsFeatureOn(db);
  return { featureOn, entitled: featureOn && (await workflowsEntitled(db, tenantId, now)) };
}

/**
 * Who may edit: tenant admins and agent managers (viewers read only). Workflows act on every contact of the business, so a member
 * limited to some branches can read them but not change them.
 */
export function canEditWorkflows(ctx: Ctx): boolean {
  return ctx.role !== "viewer" && !ctx.readOnly && !isRestricted(ctx.branchIds);
}
export function assertEdit(ctx: Ctx) {
  assertWrite(ctx);
  if (isRestricted(ctx.branchIds)) throw new UserError("Workflows act on the whole business, so only members with access to every branch can change them.");
}
async function assertEntitled(db: Db, ctx: Ctx) {
  const a = await workflowsAccess(db, ctx.tenantId);
  if (!a.featureOn || !a.entitled) throw new UserError("AI Workflows is not active on your plan.");
}

/* ---------- reads ---------- */

export interface WorkflowRow { id: string; name: string; enabled: boolean; current_version: number; published: boolean; trigger_type: string | null; has_draft: boolean;
  last_run_at: Date | null; last_run_status: string | null; runs_today: number; updated_at: Date }
export async function listWorkflows(db: Q, tenantId: string, now = new Date()): Promise<WorkflowRow[]> {
  return (await db.query(`select w.id, w.name, w.enabled, w.current_version, w.trigger_type, w.updated_at, (w.draft is not null) as has_draft,
      exists (select 1 from workflow_versions v where v.workflow_id=w.id) as published,
      lr.created_at as last_run_at, lr.status as last_run_status,
      (select count(*)::int from workflow_runs r where r.workflow_id=w.id and r.created_at >= $2) as runs_today
    from workflows w left join lateral (select created_at, status from workflow_runs r where r.workflow_id=w.id order by created_at desc limit 1) lr on true
    where w.tenant_id=$1 order by w.name`, [tenantId, istMidnight(now)])).rows;
}

export interface WorkflowDetail { id: string; name: string; description: string | null; enabled: boolean; current_version: number; published: boolean; draft: unknown; definition: unknown;
  versions: { version: number; created_at: Date; created_by_name: string | null }[] }
export async function getWorkflow(db: Q, tenantId: string, id: string): Promise<WorkflowDetail | null> {
  if (!isUuid(id)) return null;
  const w = (await db.query(`select w.id, w.name, w.description, w.enabled, w.current_version, w.draft, v.definition
    from workflows w left join workflow_versions v on v.workflow_id=w.id and v.version=w.current_version where w.id=$1 and w.tenant_id=$2`, [id, tenantId])).rows[0];
  if (!w) return null;
  const versions = (await db.query(`select v.version, v.created_at, coalesce(p.full_name, p.email) as created_by_name from workflow_versions v left join profiles p on p.user_id=v.created_by
    where v.workflow_id=$1 and v.tenant_id=$2 order by v.version desc limit 20`, [id, tenantId])).rows;
  return { ...w, published: !!w.definition, versions };
}

/** Everything the builder's dropdowns need, scoped to the tenant. Webhook URLs are reduced to their host. */
export interface BuilderOptions {
  agents: { id: string; name: string }[]; lists: { id: string; name: string }[]; webhooks: { id: string; label: string; enabled: boolean }[];
  members: { id: string; name: string; role: string }[]; campaigns: { id: string; name: string }[];
  fields: { key: string; label: string }[]; outcomes: string[];
}
export async function builderOptions(db: Q, tenantId: string): Promise<BuilderOptions> {
  const [agents, lists, hooks, members, campaigns, fields, outs] = await Promise.all([
    db.query("select a.id, a.name from agents a join products p on p.id=a.product_id and p.slug='calling' where a.tenant_id=$1 and a.status <> 'archived' order by a.name", [tenantId]),
    db.query("select id, name from contact_lists where tenant_id=$1 order by name", [tenantId]),
    db.query("select id, url, enabled from webhooks where tenant_id=$1 order by url", [tenantId]),
    db.query("select m.user_id as id, coalesce(p.full_name, p.email, 'Team member') as name, m.role from memberships m left join profiles p on p.user_id=m.user_id where m.tenant_id=$1 order by 2", [tenantId]),
    db.query("select id, name from campaigns where tenant_id=$1 order by created_at desc limit 50", [tenantId]),
    db.query("select distinct on (key) key, label from collect_fields where tenant_id=$1 order by key, label", [tenantId]),
    db.query(`select distinct o as outcome from agents a join agent_versions v on v.agent_id=a.id and v.version=a.current_version,
      jsonb_array_elements_text(case when jsonb_typeof(v.config->'outcomes')='array' then v.config->'outcomes' else '[]'::jsonb end) o where a.tenant_id=$1 order by 1 limit 100`, [tenantId]),
  ]);
  const host = (u: string) => { try { return new URL(u).host; } catch { return "webhook"; } };
  return { agents: agents.rows, lists: lists.rows, webhooks: hooks.rows.map(h => ({ id: h.id, label: host(h.url), enabled: h.enabled })), members: members.rows, campaigns: campaigns.rows,
    fields: fields.rows, outcomes: outs.rows.map(r => r.outcome) };
}
export function namesFrom(o: BuilderOptions): Names {
  const m = (xs: { id: string; name?: string; label?: string }[]) => Object.fromEntries(xs.map(x => [x.id, x.name ?? x.label ?? ""]));
  return { agents: m(o.agents), lists: m(o.lists), webhooks: m(o.webhooks), users: m(o.members), campaigns: m(o.campaigns) };
}

export interface RunRow { id: string; status: string; trigger_type: string | null; created_at: Date; finished_at: Date | null; next_run_at: Date | null; last_error: string | null; version: number;
  contact_name: string | null; contact_phone: string | null; conversation_id: string | null; steps: { step_id: string; step_type: string; status: string; attempt: number; message: string | null; created_at: Date }[] }
export async function listRuns(db: Q, tenantId: string, workflowId: string, limit = 50, offset = 0): Promise<{ total: number; runs: RunRow[] }> {
  const total = (await db.query("select count(*)::int n from workflow_runs where tenant_id=$1 and workflow_id=$2", [tenantId, workflowId])).rows[0].n as number;
  const runs = (await db.query(`select r.id, r.status, r.trigger_type, r.created_at, r.finished_at, r.next_run_at, r.last_error, r.version, r.conversation_id, c.name as contact_name, c.phone as contact_phone
    from workflow_runs r left join contacts c on c.id=r.contact_id where r.tenant_id=$1 and r.workflow_id=$2 order by r.created_at desc limit $3 offset $4`, [tenantId, workflowId, limit, offset])).rows;
  const steps = runs.length ? (await db.query(`select run_id, step_id, step_type, status, attempt, message, created_at from workflow_run_steps where tenant_id=$1 and run_id = any($2::uuid[]) order by created_at, seq`,
    [tenantId, runs.map(r => r.id)])).rows : [];
  return { total, runs: runs.map(r => ({ ...r, steps: steps.filter(s => s.run_id === r.id) })) };
}

/** Recent finished conversations to test against (newest first). */
export async function sampleConversations(db: Q, tenantId: string): Promise<{ id: string; label: string }[]> {
  return (await db.query(`select v.id, coalesce(c.name, 'Unknown contact') || ' · ' || replace(v.status::text,'_',' ') || coalesce(' · ' || v.outcome, '') as label
    from conversations v left join contacts c on c.id=v.contact_id where v.tenant_id=$1 and v.processed_at is not null order by v.created_at desc limit 25`, [tenantId])).rows;
}
/** Used when the business has no calls yet. */
export const BUILT_IN_SAMPLE: RunContext = {
  eventType: "conversation.completed", status: "completed", outcome: "Promised to pay", channel: "voice", direction: "outbound", conversationId: "sample", duration_sec: 95, sentiment: 0.6,
  extracted: { will_pay: "yes", promise_date: "2026-12-10", amount: "5000" },
  contact: { id: "sample", name: "Ravi Kumar", phone: "+919876543210", tags: ["fees"], list_id: null, custom: {}, no_answer_count: 0 }, call: { attempt: 1 },
};

/* ---------- writes (audited) ---------- */

const cleanName = (s: unknown) => {
  const v = String(s ?? "").trim().replace(/\s+/g, " ");
  if (v.length < 2) throw new UserError("Give the workflow a name (at least 2 characters).");
  return v.slice(0, 120);
};

export async function createWorkflow(db: Db, ctx: Ctx, o: { name?: string; templateKey?: string | null }): Promise<string> {
  assertEdit(ctx); await assertEntitled(db, ctx);
  const t = o.templateKey ? templateByKey(o.templateKey) : undefined;
  if (o.templateKey && !t) throw new UserError("That template was not found.");
  const draft = t?.definition ?? { schemaVersion: 1, trigger: null, steps: [] };
  const id = (await db.query("insert into workflows(tenant_id,name,enabled,current_version,draft,template_key,created_by) values ($1,$2,false,0,$3,$4,$5) returning id",
    [ctx.tenantId, cleanName(o.name || t?.name || "New workflow"), JSON.stringify(draft), t?.key ?? null, ctx.userId])).rows[0].id as string;
  await audit(db, ctx, "workflow.create", "workflow", id, { template: t?.key ?? null });
  return id;
}

/** Store builder state without publishing (it may be incomplete). */
export async function saveDraft(db: Db, ctx: Ctx, id: string, name: string, draft: unknown): Promise<void> {
  assertEdit(ctx);
  if (!isUuid(id)) throw new UserError("That workflow was not found.");
  const json = JSON.stringify(draft ?? null);
  if (json.length > 100_000) throw new UserError("This workflow is too large to save.");
  const r = await db.query("update workflows set name=$3, draft=$4, updated_at=now() where id=$1 and tenant_id=$2", [id, ctx.tenantId, cleanName(name), json]);
  if (!r.rowCount) throw new UserError("That workflow was not found.");
  await audit(db, ctx, "workflow.save_draft", "workflow", id);
}

/** Check that every id in the definition belongs to this tenant (agents, lists, webhooks, people, campaigns). */
async function checkReferences(db: Q, tenantId: string, def: ReturnType<typeof validateDefinition> & { ok: true }): Promise<string[]> {
  const d = def.definition, errs: string[] = [];
  const want = { agents: new Set<string>(), lists: new Set<string>(), webhooks: new Set<string>(), users: new Set<string>(), campaigns: new Set<string>() };
  if (d.trigger.type === "conversation.completed") { d.trigger.agentIds.forEach(x => want.agents.add(x)); d.trigger.campaignIds.forEach(x => want.campaigns.add(x)); }
  if (d.trigger.type === "campaign.completed") { d.trigger.agentIds.forEach(x => want.agents.add(x)); d.trigger.campaignIds.forEach(x => want.campaigns.add(x)); }
  if (d.trigger.type === "contact.added") d.trigger.listIds.forEach(x => want.lists.add(x));
  for (const s of allSteps(d.steps)) {
    if (s.type === "call") want.agents.add(s.agentId);
    if (s.type === "move_list") want.lists.add(s.listId);
    if (s.type === "webhook") want.webhooks.add(s.webhookId);
    if (s.type === "email" && s.to === "users") s.userIds.forEach(x => want.users.add(x));
    if (s.type === "mark_result" && s.assignTo) want.users.add(s.assignTo);
  }
  const check = async (set: Set<string>, sql: string, what: string) => {
    if (!set.size) return;
    const found = new Set((await db.query(sql, [tenantId, [...set]])).rows.map(r => r.id as string));
    if ([...set].some(x => !found.has(x))) errs.push(`A ${what} used in this workflow no longer exists. Pick it again.`);
  };
  await check(want.agents, "select a.id from agents a join products p on p.id=a.product_id and p.slug='calling' where a.tenant_id=$1 and a.id = any($2::uuid[])", "calling agent");
  await check(want.lists, "select id from contact_lists where tenant_id=$1 and id = any($2::uuid[])", "contact list");
  await check(want.webhooks, "select id from webhooks where tenant_id=$1 and id = any($2::uuid[])", "webhook");
  await check(want.users, "select user_id as id from memberships where tenant_id=$1 and user_id = any($2::uuid[])", "team member");
  await check(want.campaigns, "select id from campaigns where tenant_id=$1 and id = any($2::uuid[])", "campaign");
  return errs;
}

/** Publishing validates the draft and creates a new workflow_versions row; running runs keep the version they started with. */
export async function publishWorkflow(db: Db, ctx: Ctx, id: string, name: string, draft: unknown): Promise<{ ok: true; version: number } | { ok: false; errors: string[] }> {
  assertEdit(ctx); await assertEntitled(db, ctx);
  if (!isUuid(id)) throw new UserError("That workflow was not found.");
  const v = validateDefinition(draft);
  if (!v.ok) return v;
  const refErrors = await checkReferences(db, ctx.tenantId, v);
  if (refErrors.length) return { ok: false, errors: refErrors };
  const version = await tx(db, async c => {
    const w = (await c.query("select id, trigger_type, enabled from workflows where id=$1 and tenant_id=$2 for update", [id, ctx.tenantId])).rows[0];
    if (!w) throw new UserError("That workflow was not found.");
    const next = ((await c.query("select coalesce(max(version),0)::int n from workflow_versions where workflow_id=$1", [id])).rows[0].n as number) + 1;
    await c.query("insert into workflow_versions(tenant_id,workflow_id,version,definition,created_by) values ($1,$2,$3,$4,$5)", [ctx.tenantId, id, next, JSON.stringify(v.definition), ctx.userId]);
    // A changed trigger starts counting from now (no back-fill of old contacts or missed schedule slots).
    await c.query(`update workflows set name=$3, current_version=$4, trigger_type=$5, draft=null, updated_at=now(),
      trigger_cursor=case when trigger_type is distinct from $5 then now() else coalesce(trigger_cursor, now()) end where id=$1 and tenant_id=$2`,
      [id, ctx.tenantId, cleanName(name), next, v.definition.trigger.type]);
    await audit(c, ctx, "workflow.publish", "workflow", id, { version: next, trigger: v.definition.trigger.type, steps: allSteps(v.definition.steps).length });
    return next;
  });
  return { ok: true, version };
}

export async function setWorkflowEnabled(db: Db, ctx: Ctx, id: string, enabled: boolean): Promise<void> {
  assertEdit(ctx);
  if (enabled) await assertEntitled(db, ctx);
  if (!isUuid(id)) throw new UserError("That workflow was not found.");
  const w = (await db.query("select enabled, exists (select 1 from workflow_versions v where v.workflow_id=w.id) as published from workflows w where id=$1 and tenant_id=$2", [id, ctx.tenantId])).rows[0];
  if (!w) throw new UserError("That workflow was not found.");
  if (enabled && !w.published) throw new UserError("Publish the workflow before switching it on.");
  if (w.enabled === enabled) return;
  // Switching on starts the clock for polled triggers, so contacts added or schedule slots missed while it was off do not fire.
  await db.query(`update workflows set enabled=$3, updated_at=now(), trigger_cursor=case when $3 then now() else trigger_cursor end where id=$1 and tenant_id=$2`, [id, ctx.tenantId, enabled]);
  await audit(db, ctx, enabled ? "workflow.enable" : "workflow.disable", "workflow", id);
}

export async function deleteWorkflow(db: Db, ctx: Ctx, id: string): Promise<void> {
  assertEdit(ctx);
  if (!isUuid(id)) throw new UserError("That workflow was not found.");
  const r = await db.query("delete from workflows where id=$1 and tenant_id=$2 returning name", [id, ctx.tenantId]);
  if (!r.rowCount) throw new UserError("That workflow was not found.");
  await audit(db, ctx, "workflow.delete", "workflow", id, { name: r.rows[0].name });
}

/** Dry run of the builder's current (unsaved) definition against a real or built-in sample conversation. Read-only. */
export async function testRun(db: Db, ctx: Ctx, draft: unknown, conversationId: string | null, now = new Date()): Promise<{ errors?: string[]; result?: DryRunResult; sample: string }> {
  const v = validateDefinition(draft);
  if (!v.ok) return { errors: v.errors, sample: "" };
  let sample = BUILT_IN_SAMPLE, label = "Built-in sample (Ravi Kumar promised to pay)";
  if (conversationId) {
    if (!isUuid(conversationId)) throw new UserError("That conversation was not found.");
    const c = await conversationContext(db, ctx.tenantId, conversationId);
    if (!c) throw new UserError("That conversation was not found.");
    sample = c; label = `${c.contact?.name ?? "Unknown contact"} · ${c.status}${c.outcome ? ` · ${c.outcome}` : ""}`;
  }
  const names = namesFrom(await builderOptions(db, ctx.tenantId));
  return { result: dryRun(v.definition, sample, now, names), sample: label };
}

export async function runNow(db: Db, ctx: Ctx, id: string, contactId: string | null): Promise<string> {
  assertEdit(ctx);
  if (!isUuid(id) || (contactId && !isUuid(contactId))) throw new UserError("That workflow was not found.");
  try { const runId = await startManualRun(db, { tenantId: ctx.tenantId, workflowId: id, actorId: ctx.userId, contactId }); await audit(db, ctx, "workflow.run_manual", "workflow", id, { run_id: runId }); return runId; }
  catch (e) { if ((e as Error).name === "WorkflowInputError") throw new UserError((e as Error).message); throw e; }
}
