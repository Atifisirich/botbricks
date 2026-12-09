/**
 * Test mode: the business tries an agent on its own test numbers. The platform pays, so the numbers and the count are limited.
 * Tenant scope always comes from the session.
 */
import { toE164IN } from "@botbricks/core";
import { UserError, audit, isUuid, type Ctx, type Db, type Q } from "@/lib/campaigns/common";
import { createOnDemandCall } from "@/lib/campaigns/service";

export const MAX_TEST_NUMBERS = 5;

export interface TestNumber { phone: string; name: string }
export const listTestNumbers = async (q: Q, tenantId: string): Promise<TestNumber[]> =>
  (await q.query("select phone, name from test_numbers where tenant_id=$1 order by created_at, phone", [tenantId])).rows;

export async function addTestNumber(db: Db, ctx: Ctx, name: string, phone: string): Promise<void> {
  if (ctx.role === "viewer") throw new UserError("Your role is read-only. Ask your business admin to add test numbers.");
  const e164 = toE164IN(phone);
  if (!e164) throw new UserError("Enter a 10-digit Indian mobile number.");
  const who = name.trim().slice(0, 80);
  if (!who) throw new UserError("Enter whose number it is.");
  const have = await listTestNumbers(db, ctx.tenantId);
  if (!have.some(n => n.phone === e164) && have.length >= MAX_TEST_NUMBERS) throw new UserError(`You can keep ${MAX_TEST_NUMBERS} test numbers. Remove one to add another.`);
  await db.query("insert into test_numbers(tenant_id,phone,name,added_by) values ($1,$2,$3,$4) on conflict (tenant_id,phone) do update set name=excluded.name", [ctx.tenantId, e164, who, ctx.userId]);
  await audit(db, ctx, "test_number.add", "test_number", null, { phone: e164 });
}
export async function removeTestNumber(db: Db, ctx: Ctx, phone: string): Promise<void> {
  if (ctx.role === "viewer") throw new UserError("Your role is read-only.");
  const r = await db.query("delete from test_numbers where tenant_id=$1 and phone=$2", [ctx.tenantId, phone]);
  if (r.rowCount) await audit(db, ctx, "test_number.remove", "test_number", null, { phone });
}

export interface Tally { tries: number; answered: number; seconds: number; costPaise: number }
export interface TestUsage { client: Tally; team: Tally; limit: number; left: number }
const none = (): Tally => ({ tries: 0, answered: 0, seconds: 0, costPaise: 0 });

/** Test calls per agent. A call still on its way counts as used, so the limit cannot be overshot. */
export async function testUsage(q: Q, tenantId: string, agentId?: string): Promise<Map<string, TestUsage>> {
  const rows = (await q.query(`select a.id, a.test_limit, c.test_by,
      count(c.id)::int as tries,
      count(c.id) filter (where v.status='completed' or v.status in ('queued','in_progress') or (v.id is null and c.status='running'))::int as answered,
      coalesce(sum(v.duration_sec) filter (where v.status='completed'),0)::float as seconds,
      coalesce(sum(u.provider_cost_paise),0)::float as cost
    from agents a
    left join campaigns c on c.agent_id=a.id and c.is_test
    left join lateral (select id, status, duration_sec from conversations where campaign_id=c.id order by created_at desc limit 1) v on true
    left join usage_records u on u.conversation_id=v.id
    where a.tenant_id=$1 and a.status <> 'archived' and ($2::uuid is null or a.id=$2) group by a.id, c.test_by`, [tenantId, agentId ?? null])).rows;
  const out = new Map<string, TestUsage>();
  for (const r of rows) {
    const u = out.get(r.id) ?? out.set(r.id, { client: none(), team: none(), limit: r.test_limit, left: r.test_limit }).get(r.id)!;
    if (!r.test_by) continue;
    const t = r.test_by === "client" ? u.client : u.team;
    Object.assign(t, { tries: r.tries, answered: r.answered, seconds: r.seconds, costPaise: Math.round(r.cost) });
    u.left = Math.max(0, u.limit - u.client.answered);
  }
  return out;
}
export const usageOf = async (q: Q, tenantId: string, agentId: string): Promise<TestUsage> =>
  (await testUsage(q, tenantId, agentId)).get(agentId) ?? { client: none(), team: none(), limit: 0, left: 0 };

/** Is the agent with the business to try right now? */
export const inTest = async (q: Q, tenantId: string, agentId: string): Promise<boolean> =>
  !!(await q.query("select 1 from reviews where tenant_id=$1 and agent_id=$2 and status in ('waiting','approved','changes') limit 1", [tenantId, agentId])).rowCount;

/** A business rings one of its test numbers with an agent that is in test mode. */
export async function startClientTest(db: Db, ctx: Ctx, agentId: string, phone: string, now = new Date()): Promise<{ campaignId: string; startsNow: boolean }> {
  if (ctx.role === "viewer") throw new UserError("Your role is read-only. Ask your business admin to make the test call.");
  if (!isUuid(agentId) || !(await inTest(db, ctx.tenantId, agentId))) throw new UserError("This agent is not in test mode.");
  const number = (await listTestNumbers(db, ctx.tenantId)).find(n => n.phone === phone);
  if (!number) throw new UserError("Choose one of your test numbers.");
  return createOnDemandCall(db, ctx, {
    agentId, name: number.name, phone: number.phone, test: true, testBy: "client",
    // Checked under the agent's lock, so two clicks cannot both take the last free call.
    guard: async c => {
      await c.query("select 1 from agents where id=$1 and tenant_id=$2 for update", [agentId, ctx.tenantId]);
      const u = await usageOf(c, ctx.tenantId, agentId);
      if (u.left <= 0) throw new UserError(`All ${u.limit} free test calls are used. Tell us if it is ready to go live, or ask us for more.`);
      if (u.client.tries >= u.limit * 3) throw new UserError("Too many test calls that were not picked up. Ask us to continue.");
      const busy = await c.query(`select 1 from campaigns where tenant_id=$1 and agent_id=$2 and is_test and test_by='client' and status='running' and created_at > now() - interval '15 minutes'`, [ctx.tenantId, agentId]);
      if (busy.rowCount) throw new UserError("A test call is already on its way. Wait for it to finish.");
    },
  }, now);
}

export async function setTestLimit(db: Db, ctx: Ctx, agentId: string, limit: number): Promise<void> {
  if (!Number.isInteger(limit) || limit < 0 || limit > 1000) throw new UserError("Choose a limit from 0 to 1000.");
  const r = isUuid(agentId) ? await db.query("update agents set test_limit=$3 where id=$1 and tenant_id=$2", [agentId, ctx.tenantId, limit]) : { rowCount: 0 };
  if (!r.rowCount) throw new UserError("That agent was not found.");
  await audit(db, ctx, "agent.test_limit", "agent", agentId, { limit });
}
