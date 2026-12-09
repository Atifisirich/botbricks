import ExcelJS from "exceljs";
import { UserError, assertWrite, audit, isUuid, num, type Ctx, type Db, type Q } from "../campaigns/common";
import { branchAllowed, branchCond, type BranchIds } from "../auth/branch";
import { exportMatrix, safeCell, toCsv, type FieldDef, type ResultRow } from "./pivot";

export type Scope = { agentId: string; campaignId?: undefined } | { campaignId: string; agentId?: undefined };

export interface ResultFilters {
  outcome?: string; status?: string; q?: string; from?: string; to?: string;
  /** "open" = not yet actioned, "done" = actioned */
  actioned?: "open" | "done"; assignedTo?: string; page?: number; pageSize?: number;
}
export const EXPORT_ROW_LIMIT = 50_000;

export async function getFields(db: Q, tenantId: string, agentId: string): Promise<FieldDef[]> {
  return (await db.query("select key,label,type,options from collect_fields where agent_id=$1 and tenant_id=$2 order by sort_order, key", [agentId, tenantId])).rows;
}

/** Resolve a scope to the agent whose fields define the columns. Returns null when it is not this tenant's. */
export async function resolveScope(db: Q, tenantId: string, scope: Scope, branchIds?: BranchIds): Promise<{ agentId: string; title: string; campaignName?: string } | null> {
  if (scope.campaignId) {
    if (!isUuid(scope.campaignId)) return null;
    const r = (await db.query("select c.agent_id, c.name, coalesce(c.branch_id, a.branch_id) as branch_id from campaigns c join agents a on a.id=c.agent_id where c.id=$1 and c.tenant_id=$2", [scope.campaignId, tenantId])).rows[0];
    return r && branchAllowed(branchIds, r.branch_id) ? { agentId: r.agent_id, title: r.name, campaignName: r.name } : null;
  }
  if (!isUuid(scope.agentId)) return null;
  const r = (await db.query("select id, name, branch_id from agents where id=$1 and tenant_id=$2", [scope.agentId, tenantId])).rows[0];
  return r && branchAllowed(branchIds, r.branch_id) ? { agentId: r.id, title: r.name } : null;
}

/**
 * One row per contact (the most recent call), with attempts = number of calls to that contact in scope.
 * Campaign scope groups by the campaign's contact slot; agent scope groups by contact across campaigns.
 * Calls with no contact (inbound) are their own row.
 */
export interface ResultStats { people: number; answered: number; needsFollowUp: number; outcomes: { outcome: string; count: number }[] }

export async function getResults(db: Q, tenantId: string, scope: Scope, f: ResultFilters = {}, opts: { all?: boolean } = {}, branchIds?: BranchIds): Promise<{ rows: ResultRow[]; total: number; fields: FieldDef[]; outcomes: string[]; stats: ResultStats }> {
  const sc = await resolveScope(db, tenantId, scope, branchIds);
  if (!sc) throw new UserError("We could not find that agent or campaign.");
  const fields = await getFields(db, tenantId, sc.agentId);

  const params: unknown[] = [tenantId];
  const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
  // Calls outside the member's branches never appear, even inside an agent/campaign they can open (effective branch = call, else its agent).
  const scopeSql = (scope.campaignId ? `v.campaign_id = ${p(scope.campaignId)}` : `v.agent_id = ${p(scope.agentId)} and not exists (select 1 from campaigns t where t.id=v.campaign_id and t.is_test)`)
    + ` and ${branchCond(branchIds, "coalesce(v.branch_id, (select a2.branch_id from agents a2 where a2.id=v.agent_id))", params)}`;
  const scopeParamCount = params.length;
  const gkey = scope.campaignId ? "coalesce(v.campaign_contact_id::text, v.id::text)" : "coalesce(v.contact_id::text, v.id::text)";

  const where: string[] = [];
  if (f.outcome) where.push(`b.outcome = ${p(f.outcome)}`);
  if (f.status) where.push(`b.status::text = ${p(f.status)}`);
  if (f.q?.trim()) { const l = p(`%${f.q.trim().replace(/[%_\\]/g, m => "\\" + m)}%`); where.push(`(ct.name ilike ${l} or ct.phone like ${l} or b.summary ilike ${l})`); }
  if (f.from) where.push(`b.created_at >= (${p(f.from)}::date::timestamp at time zone 'Asia/Kolkata')`);
  if (f.to) where.push(`b.created_at < ((${p(f.to)}::date + 1)::timestamp at time zone 'Asia/Kolkata')`);
  if (f.actioned === "open") where.push("coalesce(er.actioned,false) = false");
  if (f.actioned === "done") where.push("er.actioned = true");
  if (f.assignedTo) where.push(isUuid(f.assignedTo) ? `er.assigned_to = ${p(f.assignedTo)}` : "false");
  const w = where.length ? "and " + where.join(" and ") : "";

  const pageSize = opts.all ? EXPORT_ROW_LIMIT : Math.min(Math.max(f.pageSize ?? 25, 1), 100);
  const offset = opts.all ? 0 : (Math.max(f.page ?? 1, 1) - 1) * pageSize;

  const cte = `
    with base as (
      select v.*, count(*) over (partition by ${gkey}) as attempts,
             row_number() over (partition by ${gkey} order by v.created_at desc, v.id desc) as rn
      from conversations v where v.tenant_id=$1 and ${scopeSql}
    )`;
  const body = `from base b
      left join contacts ct on ct.id=b.contact_id and ct.tenant_id=$1
      left join campaigns cp on cp.id=b.campaign_id and cp.tenant_id=$1
      left join extracted_results er on er.conversation_id=b.id and er.tenant_id=$1
      left join profiles pr on pr.user_id=er.assigned_to
      where b.rn=1 ${w}`;

  const total = num((await db.query(`${cte} select count(*) n ${body}`, params)).rows[0].n);
  const rows = (await db.query(`${cte}
    select b.id as conversation_id, ct.name as contact_name, ct.phone as contact_phone, cp.name as campaign_name, b.status::text as status, b.outcome,
           b.attempts::int as attempts, b.duration_sec, b.sentiment, coalesce(b.started_at, b.created_at) as started_at,
           coalesce(er.actioned,false) as actioned, er.assigned_to, pr.full_name as assigned_name, er.notes, coalesce(er."values",'{}'::jsonb) as values
    ${body} order by b.created_at desc, b.id limit ${pageSize} offset ${offset}`, params)).rows;

  const outcomes = (await db.query(`select distinct outcome from conversations v where v.tenant_id=$1 and ${scopeSql} and outcome is not null order by 1`, params.slice(0, scopeParamCount))).rows.map(r => r.outcome as string);

  // Headline numbers over everyone in scope (latest call per person), ignoring filters.
  const sp = params.slice(0, scopeParamCount);
  const st = (await db.query(`${cte}
    select count(*)::int people, count(*) filter (where b.status='completed')::int answered,
           count(*) filter (where b.status='completed' and not coalesce(er.actioned,false))::int open
    from base b left join extracted_results er on er.conversation_id=b.id and er.tenant_id=$1 where b.rn=1`, sp)).rows[0];
  const top = (await db.query(`${cte} select b.outcome, count(*)::int n from base b where b.rn=1 and b.status='completed' and b.outcome is not null group by 1 order by 2 desc, 1 limit 4`, sp)).rows;
  const stats: ResultStats = { people: st.people, answered: st.answered, needsFollowUp: st.open, outcomes: top.map(r => ({ outcome: r.outcome as string, count: r.n as number })) };

  return {
    total, fields, outcomes, stats,
    rows: rows.map(r => ({
      conversationId: r.conversation_id, contactName: r.contact_name, contactPhone: r.contact_phone, campaignName: r.campaign_name, status: r.status, outcome: r.outcome,
      attempts: r.attempts, durationSec: r.duration_sec, sentiment: r.sentiment == null ? null : Number(r.sentiment), startedAt: r.started_at,
      actioned: r.actioned, assignedTo: r.assigned_to, assignedName: r.assigned_name, notes: r.notes, values: r.values ?? {},
    })),
  };
}

/* ---------- export ---------- */

export async function exportResults(db: Db, ctx: Ctx, scope: Scope, f: ResultFilters, format: "csv" | "xlsx"): Promise<{ filename: string; contentType: string; body: Buffer }> {
  const t = (await db.query("select exports_enabled from tenants where id=$1", [ctx.tenantId])).rows[0];
  if (!t) throw new UserError("Account not found.");
  if (!t.exports_enabled) throw new UserError("Exports are turned off for your account. Ask your administrator or BotBricks support to enable them.");
  const sc = await resolveScope(db, ctx.tenantId, scope, ctx.branchIds);
  if (!sc) throw new UserError("We could not find that agent or campaign.");
  const { rows, fields, total } = await getResults(db, ctx.tenantId, scope, f, { all: true }, ctx.branchIds);
  const m = exportMatrix(rows, fields);
  const stamp = new Date().toISOString().slice(0, 10);
  const base = `${sc.title.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "results"}-${stamp}`;
  await audit(db, ctx, "results.export", scope.campaignId ? "campaign" : "agent", scope.campaignId ?? scope.agentId ?? null, { format, rows: total });
  if (format === "csv") return { filename: `${base}.csv`, contentType: "text/csv; charset=utf-8", body: Buffer.from(toCsv(m), "utf8") };
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet("Results");
  ws.addRow(m.header).font = { bold: true };
  for (const r of m.body) ws.addRow(r.map(safeCell));
  ws.views = [{ state: "frozen", ySplit: 1 }];
  return { filename: `${base}.xlsx`, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", body: Buffer.from(await wb.xlsx.writeBuffer()) };
}

/* ---------- call detail ---------- */

export interface CallDetail {
  id: string; agentName: string; agentVersion: number; contactName: string | null; contactPhone: string | null; campaignId: string | null; campaignName: string | null;
  direction: string; channel: string; status: string; outcome: string | null; sentiment: number | null; summary: string | null; durationSec: number | null; recordingPath: string | null;
  createdAt: Date; startedAt: Date | null; endedAt: Date | null; processedAt: Date | null;
  turns: { role: string; text: string; at?: string }[]; values: Record<string, unknown>; fields: FieldDef[];
  cost: { billedMinutes: number; amountPaise: number; bundledUsed: number } | null;
  followUp: { actioned: boolean; assignedTo: string | null; notes: string | null } | null;
  nextStep: string | null;
}

export async function getCallDetail(db: Q, tenantId: string, conversationId: string, branchIds?: BranchIds): Promise<CallDetail | null> {
  if (!isUuid(conversationId)) return null;
  const params: unknown[] = [conversationId, tenantId];
  const bc = branchCond(branchIds, "coalesce(v.branch_id, a.branch_id)", params);
  const r = (await db.query(`select v.*, a.name as agent_name, ct.name as contact_name, ct.phone as contact_phone, cp.name as campaign_name,
      t.turns, er.id as er_id, er."values", er.actioned, er.assigned_to, er.notes, er.next_step,
      u.billed_units, u.amount_paise, u.bundled_used
    from conversations v join agents a on a.id=v.agent_id
    left join contacts ct on ct.id=v.contact_id and ct.tenant_id=v.tenant_id
    left join campaigns cp on cp.id=v.campaign_id and cp.tenant_id=v.tenant_id
    left join transcripts t on t.conversation_id=v.id and t.tenant_id=v.tenant_id
    left join extracted_results er on er.conversation_id=v.id and er.tenant_id=v.tenant_id
    left join usage_records u on u.conversation_id=v.id and u.tenant_id=v.tenant_id
    where v.id=$1 and v.tenant_id=$2 and ${bc}`, params)).rows[0];
  if (!r) return null;
  return {
    id: r.id, agentName: r.agent_name, agentVersion: r.agent_version, contactName: r.contact_name, contactPhone: r.contact_phone, campaignId: r.campaign_id, campaignName: r.campaign_name,
    direction: r.direction, channel: r.channel, status: r.status, outcome: r.outcome, sentiment: r.sentiment == null ? null : Number(r.sentiment), summary: r.summary, durationSec: r.duration_sec,
    recordingPath: r.recording_path, createdAt: r.created_at, startedAt: r.started_at, endedAt: r.ended_at, processedAt: r.processed_at,
    turns: Array.isArray(r.turns) ? r.turns : [], values: r.values ?? {}, fields: await getFields(db, tenantId, r.agent_id),
    cost: r.amount_paise == null ? null : { billedMinutes: Number(r.billed_units), amountPaise: num(r.amount_paise), bundledUsed: Number(r.bundled_used) },
    followUp: r.er_id ? { actioned: r.actioned, assignedTo: r.assigned_to, notes: r.notes } : null,
    nextStep: r.next_step ?? null,
  };
}

/** Only play recordings that are plain http(s) links; storage-backed paths need a signing route that does not exist yet. */
export const playableRecording = (path: string | null) => path && /^https?:\/\//i.test(path) ? path : null;

/* ---------- follow-ups ---------- */

export async function listAssignees(db: Q, tenantId: string): Promise<{ userId: string; name: string }[]> {
  return (await db.query(`select m.user_id as "userId", coalesce(nullif(p.full_name,''), p.email, 'User ' || left(m.user_id::text, 8)) as name
    from memberships m left join profiles p on p.user_id=m.user_id where m.tenant_id=$1 order by 2`, [tenantId])).rows;
}

export interface FollowUpPatch { actioned?: boolean; assignedTo?: string | null; notes?: string | null }
/** Update follow-up columns on a call's extracted_results row. Assignee must be a member of this tenant. */
export async function updateFollowUp(db: Db, ctx: Ctx, conversationId: string, patch: FollowUpPatch): Promise<void> {
  assertWrite(ctx);
  if (!isUuid(conversationId)) throw new UserError("That call was not found.");
  if (patch.assignedTo) {
    const m = (await db.query("select 1 from memberships where tenant_id=$1 and user_id=$2", [ctx.tenantId, patch.assignedTo])).rowCount;
    if (!m) throw new UserError("You can only assign follow-ups to people in your team.");
  }
  const cv = (await db.query("select coalesce(v.branch_id, a.branch_id) as branch_id from conversations v join agents a on a.id=v.agent_id where v.id=$1 and v.tenant_id=$2", [conversationId, ctx.tenantId])).rows[0];
  if (!cv || !branchAllowed(ctx.branchIds, cv.branch_id)) throw new UserError("That call was not found.");
  const sets: string[] = []; const params: unknown[] = [conversationId, ctx.tenantId];
  const add = (col: string, v: unknown) => { params.push(v); sets.push(`${col}=$${params.length}`); };
  if (patch.actioned !== undefined) add("actioned", patch.actioned);
  if (patch.assignedTo !== undefined) add("assigned_to", patch.assignedTo || null);
  if (patch.notes !== undefined) add("notes", patch.notes?.trim().slice(0, 2000) || null);
  if (!sets.length) return;
  const r = await db.query(`update extracted_results set ${sets.join(", ")} where conversation_id=$1 and tenant_id=$2`, params);
  if (!r.rowCount) throw new UserError("That call has no results to follow up on yet.");
  await audit(db, ctx, "results.follow_up", "conversation", conversationId, { ...patch, notes: patch.notes === undefined ? undefined : "(updated)" });
}
