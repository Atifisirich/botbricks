/** The platform team's view across every business. Callers have checked that the person is on the team. */
import { AGENT_SLOTS } from "@botbricks/core";
import { toRequest, type BuildRequest } from "@/lib/studio";
import { UserError, isUuid, type Q } from "@/lib/campaigns/common";

export type Stage = "building" | "testing" | "changes" | "okay" | "live";
export interface AgentLine {
  id: string; name: string; tenantId: string; tenantName: string; stage: Stage;
  /** Live (or paused) already, whatever is being tested now. */ liveAlready: boolean; paused: boolean;
  note: string | null; testsByClient: number; testLimit: number;
}
export const STAGE_LABEL: Record<Stage, string> = { building: "Building", testing: "In test", changes: "Changes asked", okay: "Client said okay", live: "Live" };

export async function agentLines(q: Q, tenantId?: string): Promise<AgentLine[]> {
  const rows = (await q.query(`select a.id, a.name, a.status::text as status, a.live_version, a.test_limit, a.tenant_id, t.name as tenant_name, r.status as review, r.customer_note,
      (select count(*)::int from campaigns c where c.agent_id=a.id and c.is_test and c.test_by='client'
        and (c.status='running' or exists (select 1 from conversations v where v.campaign_id=c.id and v.status='completed'))) as used
    from agents a join tenants t on t.id=a.tenant_id join products p on p.id=a.product_id and p.slug='calling'
    left join lateral (select status, customer_note from reviews where agent_id=a.id and status in ('waiting','approved','changes') order by sent_at desc limit 1) r on true
    where a.status <> 'archived' and ($1::uuid is null or a.tenant_id=$1)
      -- the owner's own practice workspace stays out of the way unless asked for by name
      and ($1::uuid is not null or not exists (select 1 from memberships m join platform_admins pa on pa.user_id=m.user_id where m.tenant_id=a.tenant_id))
    order by t.name, a.name limit 500`, [tenantId ?? null])).rows;
  return rows.map(r => {
    const liveAlready = r.live_version != null && (r.status === "active" || r.status === "paused");
    const stage: Stage = r.review === "approved" ? "okay" : r.review === "changes" ? "changes" : r.review === "waiting" ? "testing" : liveAlready ? "live" : "building";
    return { id: r.id, name: r.name, tenantId: r.tenant_id, tenantName: r.tenant_name, stage, liveAlready, paused: r.status === "paused", note: r.customer_note, testsByClient: r.used, testLimit: r.test_limit };
  });
}

export type RequestLine = BuildRequest & { tenantName: string };
export const openRequests = async (q: Q, tenantId?: string): Promise<RequestLine[]> =>
  (await q.query(`select r.*, t.name as tenant_name from build_requests r join tenants t on t.id=r.tenant_id
    where r.status in ('new','building') and ($1::uuid is null or r.tenant_id=$1) order by r.created_at limit 100`, [tenantId ?? null])).rows
    .map(r => ({ ...toRequest(r), tenantName: r.tenant_name }));
export async function getRequest(q: Q, id: string): Promise<RequestLine | null> {
  if (!isUuid(id)) return null;
  const r = (await q.query("select r.*, t.name as tenant_name from build_requests r join tenants t on t.id=r.tenant_id where r.id=$1", [id])).rows[0];
  return r ? { ...toRequest(r), tenantName: r.tenant_name } : null;
}

export interface Business { id: string; name: string; status: string; live: number; testing: number; building: number; requests: number; walletPaise: number; lowPaise: number; own: boolean }
export async function businesses(q: Q): Promise<Business[]> {
  const [rows, agents] = await Promise.all([
    q.query(`select t.id, t.name, t.status::text as status, coalesce(w.balance_paise,0)::float as wallet, coalesce(w.low_threshold_paise,0)::float as low,
        (select count(*)::int from build_requests r where r.tenant_id=t.id and r.status='new') as requests,
        exists (select 1 from memberships m join platform_admins pa on pa.user_id=m.user_id where m.tenant_id=t.id) as own
      from tenants t left join wallets w on w.tenant_id=t.id order by own, t.created_at desc limit 500`),
    q.query(`select a.tenant_id,
        count(*) filter (where a.status in ('active','paused'))::int as live,
        count(*) filter (where exists (select 1 from reviews r where r.agent_id=a.id and r.status in ('waiting','approved','changes')))::int as testing,
        count(*) filter (where a.status='draft' and not exists (select 1 from reviews r where r.agent_id=a.id and r.status in ('waiting','approved','changes')))::int as building
      from agents a join products p on p.id=a.product_id and p.slug='calling' where a.status <> 'archived' group by a.tenant_id`),
  ]);
  const by = new Map(agents.rows.map(a => [a.tenant_id as string, a]));
  return rows.rows.map(r => ({ id: r.id, name: r.name, status: r.status, own: r.own, requests: r.requests, walletPaise: r.wallet, lowPaise: r.low,
    live: by.get(r.id)?.live ?? 0, testing: by.get(r.id)?.testing ?? 0, building: by.get(r.id)?.building ?? 0 }));
}

export const SLOTS = AGENT_SLOTS;

/** Only what needs someone to do something. */
export async function today(q: Q, owner: boolean) {
  const [requests, lines, all] = await Promise.all([openRequests(q), agentLines(q), businesses(q)]);
  return {
    requests: requests.filter(r => r.status === "new" || !r.agentId),
    okay: lines.filter(a => a.stage === "okay"),
    changes: lines.filter(a => a.stage === "changes"),
    nearLimit: lines.filter(a => a.stage !== "live" && a.stage !== "building" && a.testLimit > 0 && a.testsByClient >= a.testLimit * 0.8),
    testing: lines.filter(a => a.stage === "testing"),
    lowWallet: owner ? all.filter(b => !b.own && b.live > 0 && b.walletPaise <= b.lowPaise) : [],
    counts: { businesses: all.filter(b => !b.own).length, live: lines.filter(a => a.liveAlready).length, building: lines.filter(a => a.stage === "building").length },
  };
}

/** Copy an agent's setup to another business, as a new agent being built. Their documents and phone numbers stay behind. */
export async function copyAgent(q: Q, userId: string, fromTenant: string, agentId: string, toTenant: string): Promise<string> {
  if (!isUuid(agentId) || !isUuid(toTenant) || toTenant === fromTenant) throw new UserError("Choose another business.");
  const a = (await q.query(`select a.name, a.description, a.product_id, a.board, a.board_draft, v.config, f.name as from_name, t.name as to_name
    from agents a join agent_versions v on v.agent_id=a.id and v.version=a.current_version join tenants f on f.id=a.tenant_id join tenants t on t.id=$3
    where a.id=$1 and a.tenant_id=$2 and a.status <> 'archived'`, [agentId, fromTenant, toTenant])).rows[0];
  if (!a) throw new UserError("That agent or business was not found.");
  const used = (await q.query("select count(*)::int n from agents where tenant_id=$1 and product_id=$2 and status <> 'archived'", [toTenant, a.product_id])).rows[0].n as number;
  if (used >= AGENT_SLOTS) throw new UserError(`${a.to_name} already uses all ${AGENT_SLOTS} agent slots.`);
  const swap = (v: unknown): unknown => typeof v === "string" ? v.split(a.from_name).join(a.to_name)
    : Array.isArray(v) ? v.map(swap) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swap(x)])) : v;
  const config = { ...(swap(a.config) as Record<string, unknown>), knowledge: [], transferNumber: "" };
  const { eventName: _n, eventDate: _d, ...board } = (a.board_draft ?? a.board ?? {}) as Record<string, unknown>;
  const id = (await q.query(`insert into agents(tenant_id,product_id,name,description,status,current_version,created_by,board_draft)
    values ($1,$2,$3,$4,'draft',1,$5,$6) returning id`, [toTenant, a.product_id, a.name, swap(a.description ?? ""), userId, JSON.stringify(board)])).rows[0].id as string;
  await q.query("insert into agent_versions(tenant_id,agent_id,version,config,created_by) values ($1,$2,1,$3,$4)", [toTenant, id, JSON.stringify(config), userId]);
  await q.query("insert into collect_fields(tenant_id,agent_id,key,label,type,options,required,sort_order) select $1,$2,key,label,type,options,required,sort_order from collect_fields where agent_id=$3 and tenant_id=$4", [toTenant, id, agentId, fromTenant]);
  await q.query("insert into audit_logs(tenant_id,actor_id,action,target_type,target_id,meta) values ($1,$2,'agent.copy','agent',$3,$4)", [toTenant, userId, id, JSON.stringify({ fromTenant, fromAgent: agentId })]);
  return id;
}
