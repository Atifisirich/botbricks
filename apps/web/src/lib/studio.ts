/**
 * Studio: the platform team builds; the business asks, approves and uses.
 * Callers check who is acting (team or the business) from the session; tenant scope always comes from there too.
 */
import type { PoolClient } from "pg";
import { branchAllowed } from "@/lib/auth/branch";
import { activateAgent } from "@/lib/agents/store";
import { UserError, audit, isUuid, tx, type Ctx, type Db, type Q } from "@/lib/campaigns/common";

/** What a person without building rights is told. */
export const TEAM_ONLY = "Our team sets this up for you. Use \"Ask for a change\" and we will do it.";

export type ReviewStatus = "waiting" | "approved" | "changes" | "replaced" | "live";
export interface Review { id: string; tenantId: string; agentId: string | null; workflowId: string | null; version: number; status: ReviewStatus; teamNote: string | null; customerNote: string | null; sentAt: Date; decidedAt: Date | null; byTeam: boolean }
const toReview = (r: Record<string, any>): Review => ({ id: r.id, tenantId: r.tenant_id, agentId: r.agent_id, workflowId: r.workflow_id, version: r.version, status: r.status, teamNote: r.team_note, customerNote: r.customer_note, sentAt: r.sent_at, decidedAt: r.decided_at, byTeam: r.by_team });
const text = (v: unknown, max = 1000) => String(v ?? "").trim().slice(0, max);

/** The newest review that still means something for this agent or workflow. */
export async function latestReview(q: Q, tenantId: string, target: { agentId: string } | { workflowId: string }): Promise<Review | null> {
  const [col, id] = "agentId" in target ? ["agent_id", target.agentId] : ["workflow_id", target.workflowId];
  if (!isUuid(id)) return null;
  const r = (await q.query(`select * from reviews where tenant_id=$1 and ${col}=$2 and status <> 'replaced' order by sent_at desc, id limit 1`, [tenantId, id])).rows[0];
  return r ? toReview(r) : null;
}

export interface TestCall { id: string; at: Date; status: string; durationSec: number | null; hasRecording: boolean }
/** Test calls made with one version of an agent, newest first. This is what the business listens to before approving. */
export async function testCalls(q: Q, tenantId: string, agentId: string, version: number): Promise<TestCall[]> {
  return (await q.query(`select v.id, v.created_at, v.status, v.duration_sec, v.recording_path from conversations v join campaigns c on c.id=v.campaign_id
    where v.tenant_id=$1 and v.agent_id=$2 and v.agent_version=$3 and c.name like 'Test call to %' order by v.created_at desc limit 5`, [tenantId, agentId, version]))
    .rows.map(r => ({ id: r.id, at: r.created_at, status: r.status, durationSec: r.duration_sec, hasRecording: !!r.recording_path }));
}

async function agentRow(c: Q, ctx: Ctx, agentId: string, lock = false) {
  const a = isUuid(agentId) ? (await c.query(`select id, name, status, current_version, live_version, branch_id from agents where id=$1 and tenant_id=$2${lock ? " for update" : ""}`, [agentId, ctx.tenantId])).rows[0] : null;
  if (!a || a.status === "archived" || !branchAllowed(ctx.branchIds, a.branch_id)) throw new UserError("That agent was not found.");
  return a as { id: string; name: string; status: string; current_version: number; live_version: number | null };
}

/** Team: ask the business to approve the saved agent. Needs a finished test call made after the last change. */
export async function sendAgentForReview(db: Db, ctx: Ctx, agentId: string, note: string): Promise<void> {
  await tx(db, async c => {
    const a = await agentRow(c, ctx, agentId, true);
    if (a.status === "active" && a.live_version === a.current_version) throw new UserError("This version is already live. There is nothing new to approve.");
    const cfg = (await c.query("select config from agent_versions where agent_id=$1 and version=$2", [a.id, a.current_version])).rows[0]?.config ?? {};
    if (!String(cfg.instructions ?? "").trim() || !cfg.voiceId) throw new UserError("Add a script and choose a voice first.");
    const heard = await c.query(`select 1 from conversations v join campaigns p on p.id=v.campaign_id
      where v.tenant_id=$1 and v.agent_id=$2 and v.agent_version=$3 and v.status='completed' and p.name like 'Test call to %'
        and v.created_at >= coalesce((select max(l.created_at) from audit_logs l where l.tenant_id=$1 and l.target_id=$2::text
              and l.action in ('agent.update','agent.new_version','agent.knowledge_upload','agent.knowledge_remove')), '-infinity') limit 1`, [ctx.tenantId, a.id, a.current_version]);
    if (!heard.rowCount) throw new UserError("Make a test call of this latest version first, and let it finish. The business listens to it before approving.");
    await c.query("update reviews set status='replaced' where tenant_id=$1 and agent_id=$2 and status in ('waiting','approved','changes')", [ctx.tenantId, a.id]);
    await c.query("insert into reviews(tenant_id,agent_id,version,team_note,sent_by) values ($1,$2,$3,$4,$5)", [ctx.tenantId, a.id, a.current_version, text(note) || null, ctx.userId]);
    await audit(c, ctx, "review.send", "agent", a.id, { version: a.current_version });
  });
}

/** Team: ask the business to approve the published workflow. */
export async function sendWorkflowForReview(db: Db, ctx: Ctx, workflowId: string, note: string): Promise<void> {
  await tx(db, async c => {
    const w = isUuid(workflowId) ? (await c.query("select id, current_version from workflows where id=$1 and tenant_id=$2 for update", [workflowId, ctx.tenantId])).rows[0] : null;
    if (!w) throw new UserError("That workflow was not found.");
    if (!w.current_version) throw new UserError("Publish the workflow before sending it for approval.");
    await c.query("update reviews set status='replaced' where tenant_id=$1 and workflow_id=$2 and status in ('waiting','approved','changes')", [ctx.tenantId, w.id]);
    await c.query("insert into reviews(tenant_id,workflow_id,version,team_note,sent_by) values ($1,$2,$3,$4,$5)", [ctx.tenantId, w.id, w.current_version, text(note) || null, ctx.userId]);
    await audit(c, ctx, "review.send", "workflow", w.id, { version: w.current_version });
  });
}

/**
 * Approve or ask for changes. byTeam = a teammate recording what the business said (by phone, say): it needs a note and is
 * marked as such wherever it is shown.
 */
export async function decideReview(db: Db, ctx: Ctx, reviewId: string, decision: "approved" | "changes", note: string, byTeam: boolean): Promise<Review> {
  if (!byTeam && ctx.role === "viewer") throw new UserError("Your role is read-only. Ask your business admin to approve this.");
  const said = text(note);
  if (decision === "changes" && !said) throw new UserError("Tell us what to change.");
  if (decision === "approved" && byTeam && !said) throw new UserError("Write who approved it and how, for example: \"Principal approved on the phone, 3 pm\".");
  return tx(db, async c => {
    const r = isUuid(reviewId) ? (await c.query("select * from reviews where id=$1 and tenant_id=$2 for update", [reviewId, ctx.tenantId])).rows[0] : null;
    if (!r) throw new UserError("That approval was not found.");
    if (r.agent_id) await agentRow(c, ctx, r.agent_id);
    if (r.status !== "waiting") throw new UserError("This has already been answered or replaced by a newer one. Reload the page.");
    const done = (await c.query("update reviews set status=$2, customer_note=$3, decided_by=$4, decided_at=now(), by_team=$5 where id=$1 returning *", [r.id, decision, said || null, ctx.userId, byTeam])).rows[0];
    await audit(c, ctx, decision === "approved" ? "review.approve" : "review.changes", r.agent_id ? "agent" : "workflow", r.agent_id ?? r.workflow_id, { version: r.version, byTeam });
    return toReview(done);
  });
}

/** Team: put the approved version into service. */
export async function goLive(db: Db, ctx: Ctx, agentId: string): Promise<number> {
  await agentRow(db, ctx, agentId);
  const r = await latestReview(db, ctx.tenantId, { agentId });
  if (r?.status !== "approved") throw new UserError("The business has not approved a version to switch on yet.");
  await activateAgent(ctx, agentId, r.version);
  await db.query("update reviews set status='replaced' where tenant_id=$1 and agent_id=$2 and status='live'", [ctx.tenantId, agentId]);
  await db.query("update reviews set status='live' where id=$1", [r.id]);
  return r.version;
}

/** A switched-off workflow may be switched on only when its published version was approved. */
export async function assertWorkflowApproved(q: Q, tenantId: string, workflowId: string): Promise<void> {
  const ok = isUuid(workflowId) && (await q.query(`select 1 from reviews r join workflows w on w.id=r.workflow_id and w.current_version=r.version
    where r.tenant_id=$1 and w.id=$2 and r.status in ('approved','live')`, [tenantId, workflowId])).rowCount;
  if (!ok) throw new UserError("The business has not approved this version yet. Send it for approval first.");
}

export interface Waiting { id: string; kind: "agent" | "workflow"; targetId: string; name: string; sentAt: Date; teamNote: string | null }
/** What the business has to answer. */
export async function waitingForBusiness(q: Q, tenantId: string, branchIds: string[] = []): Promise<Waiting[]> {
  return (await q.query(`select r.id, r.sent_at, r.team_note, r.agent_id, r.workflow_id, coalesce(a.name, w.name) as name
    from reviews r left join agents a on a.id=r.agent_id left join workflows w on w.id=r.workflow_id
    where r.tenant_id=$1 and r.status='waiting' and coalesce(a.status::text,'') <> 'archived'
      and (cardinality($2::uuid[]) = 0 or r.workflow_id is not null or a.branch_id = any($2::uuid[])) order by r.sent_at`, [tenantId, branchIds]))
    .rows.map(r => ({ id: r.id, kind: r.agent_id ? "agent" : "workflow", targetId: r.agent_id ?? r.workflow_id, name: r.name, sentAt: r.sent_at, teamNote: r.team_note }));
}

/* ---------- requests ---------- */
export const REQUEST_KINDS = { calls: "A calling agent", whatsapp: "A WhatsApp agent", workflow: "An automatic follow-up", dashboard: "A dashboard or report", change: "A change to something we have" } as const;
export type RequestKind = keyof typeof REQUEST_KINDS;
export const REQUEST_STATUS = { new: "Received", building: "Being built", done: "Done", closed: "Closed" } as const;
export type RequestStatus = keyof typeof REQUEST_STATUS;
export interface BuildRequest { id: string; tenantId: string; kind: RequestKind; goal: string; phone: string | null; status: RequestStatus; createdAt: Date }
const toRequest = (r: Record<string, any>): BuildRequest => ({ id: r.id, tenantId: r.tenant_id, kind: r.kind, goal: r.goal, phone: r.phone, status: r.status, createdAt: r.created_at });

export async function createRequest(db: Db, ctx: Ctx, i: { kind: string; goal: string; phone?: string }): Promise<string> {
  if (ctx.role === "viewer") throw new UserError("Your role is read-only. Ask your business admin to send this.");
  if (!(i.kind in REQUEST_KINDS)) throw new UserError("Choose what you need.");
  const goal = text(i.goal, 2000);
  if (goal.length < 10) throw new UserError("Tell us a little more about what you need.");
  const phone = text(i.phone, 20);
  if (phone && !/^\+?[0-9 -]{8,18}$/.test(phone)) throw new UserError("Enter a phone number we can call, or leave it empty.");
  const open = (await db.query("select count(*)::int n from build_requests where tenant_id=$1 and status in ('new','building')", [ctx.tenantId])).rows[0].n;
  if (open >= 10) throw new UserError("You already have 10 requests open. We will finish those first.");
  const id = (await db.query("insert into build_requests(tenant_id,kind,goal,phone,created_by) values ($1,$2,$3,$4,$5) returning id", [ctx.tenantId, i.kind, goal, phone || null, ctx.userId])).rows[0].id as string;
  await audit(db, ctx, "request.create", "build_request", id, { kind: i.kind });
  return id;
}
export const listRequests = async (q: Q, tenantId: string): Promise<BuildRequest[]> =>
  (await q.query("select * from build_requests where tenant_id=$1 order by created_at desc limit 20", [tenantId])).rows.map(toRequest);

/** Team only. */
export async function setRequestStatus(q: Q, userId: string, id: string, status: string): Promise<void> {
  if (!isUuid(id) || !(status in REQUEST_STATUS)) throw new UserError("Choose a status.");
  const r = (await q.query("update build_requests set status=$2, updated_at=now() where id=$1 returning tenant_id", [id, status])).rows[0];
  if (!r) throw new UserError("That request was not found.");
  await audit(q, { tenantId: r.tenant_id, userId, role: "tenant_admin" }, "request.status", "build_request", id, { status });
}

/* ---------- the team's view across businesses ---------- */
export interface StudioItem { tenantId: string; tenantName: string }
export interface StudioReview extends StudioItem { id: string; kind: "agent" | "workflow"; targetId: string; name: string; status: ReviewStatus; note: string | null; sentAt: Date }
export interface StudioBusiness { id: string; name: string; status: string; live: number; building: number; requests: number }
export async function studioOverview(q: Q): Promise<{ requests: (BuildRequest & StudioItem)[]; reviews: StudioReview[]; businesses: StudioBusiness[] }> {
  const [requests, reviews, businesses] = await Promise.all([
    q.query(`select r.*, t.name as tenant_name from build_requests r join tenants t on t.id=r.tenant_id where r.status in ('new','building') order by r.created_at limit 100`),
    q.query(`select r.id, r.tenant_id, t.name as tenant_name, r.agent_id, r.workflow_id, coalesce(a.name, w.name) as name, r.status, r.customer_note, r.sent_at
      from reviews r join tenants t on t.id=r.tenant_id left join agents a on a.id=r.agent_id left join workflows w on w.id=r.workflow_id
      where r.status in ('waiting','approved','changes') and coalesce(a.status::text,'') <> 'archived' order by r.sent_at desc limit 100`),
    q.query(`select t.id, t.name, t.status,
        (select count(*)::int from agents a where a.tenant_id=t.id and a.status='active') as live,
        (select count(*)::int from agents a where a.tenant_id=t.id and a.status='draft') as building,
        (select count(*)::int from build_requests r where r.tenant_id=t.id and r.status in ('new','building')) as requests
      from tenants t order by requests desc, t.created_at desc limit 500`),
  ]);
  return {
    requests: requests.rows.map(r => ({ ...toRequest(r), tenantName: r.tenant_name })),
    reviews: reviews.rows.map(r => ({ id: r.id, tenantId: r.tenant_id, tenantName: r.tenant_name, kind: r.agent_id ? "agent" : "workflow", targetId: r.agent_id ?? r.workflow_id, name: r.name, status: r.status, note: r.customer_note, sentAt: r.sent_at })),
    businesses: businesses.rows as StudioBusiness[],
  };
}

/* ---------- teammates (platform owner only) ---------- */
export const listTeam = async (q: Q): Promise<{ email: string; createdAt: Date }[]> =>
  (await q.query("select email, created_at from team_members order by email")).rows.map(r => ({ email: r.email, createdAt: r.created_at }));
export async function addTeammate(q: Q | PoolClient, userId: string, email: string): Promise<void> {
  const e = text(email, 200).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new UserError("Enter a valid email address.");
  await q.query("insert into team_members(email,added_by) values ($1,$2) on conflict (email) do nothing", [e, userId]);
  await q.query("insert into audit_logs(tenant_id,actor_id,action,target_type,target_id,meta) values (null,$1,'team_member.add','platform',null,$2)", [userId, JSON.stringify({ email: e })]);
}
export async function removeTeammate(q: Q, userId: string, email: string): Promise<void> {
  const r = await q.query("delete from team_members where email=$1", [text(email, 200).toLowerCase()]);
  if (r.rowCount) await q.query("insert into audit_logs(tenant_id,actor_id,action,target_type,target_id,meta) values (null,$1,'team_member.remove','platform',null,$2)", [userId, JSON.stringify({ email })]);
}
