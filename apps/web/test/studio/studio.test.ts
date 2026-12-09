/** The platform team builds; the business asks, approves and uses. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { pool } from "../../src/lib/db";
import { createAgent, saveAgent, type Ctx } from "../../src/lib/agents/store";
import type { AgentInput } from "../../src/lib/agents/schema";
import { listCampaignAgents, listCampaigns } from "../../src/lib/campaigns/service";
import { addTestNumber, inTest, listTestNumbers, setTestLimit, startClientTest, usageOf } from "../../src/lib/testing";
import { addTeammate, assertWorkflowApproved, createRequest, decideReview, goLive, latestReview, removeTeammate, sendAgentForReview, sendWorkflowForReview, stopTesting, testCalls, waitingForBusiness, TEAM_ONLY } from "../../src/lib/studio";
import { listAgentCards } from "../../src/lib/agent-cards";
import { loadSession } from "../../src/lib/auth/identity";
import * as agentActions from "../../src/app/agents/actions";
import * as dashboardActions from "../../src/app/dashboards/actions";
import * as workflowActions from "../../src/app/workflows/actions";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const user = randomUUID();
const ctx = (tenantId: string, role: Ctx["role"] = "tenant_admin") => ({ tenantId, userId: user, role });
let tenant: string, other: string;

const input = (over: Partial<AgentInput> = {}): AgentInput => ({
  name: "Admissions caller", job: "Follow up enquiries", description: "d", voiceId: "mock-asha", languages: ["en"],
  openingLine: "Hi, do you still want to visit our campus?", instructions: "Ask about grade and visit date.", knowledgeText: "",
  fields: [], outcomes: ["Interested", "Not interested"], transferNumber: "", voicemail: "hangup", maxDurationSec: 300, ...over,
});
async function mkTenant(name: string) {
  const id = (await pool.query("insert into tenants(name) values ($1) returning id", [name])).rows[0].id as string;
  await pool.query("insert into entitlements(tenant_id,product_id,max_active_agents,max_users,max_concurrent) select $1,id,3,5,5 from products where slug='calling'", [id]);
  return id;
}
async function mkAgent(t = tenant) { const id = await createAgent(ctx(t), {}); await saveAgent(ctx(t), id, input()); return id; }
/** A finished test call with the agent's saved version. */
async function testCall(agentId: string, t = tenant) {
  const a = (await pool.query("select current_version, product_id from agents where id=$1", [agentId])).rows[0];
  const list = (await pool.query("insert into contact_lists(tenant_id,name) values ($1,$2) returning id", [t, randomUUID()])).rows[0].id;
  const camp = (await pool.query("insert into campaigns(tenant_id,agent_id,agent_version,list_id,name,status,days,max_attempts,concurrency) values ($1,$2,$3,$4,'Test call to Owner','completed','{0,1}',1,1) returning id", [t, agentId, a.current_version, list])).rows[0].id;
  await pool.query("insert into conversations(tenant_id,product_id,channel,agent_id,agent_version,campaign_id,direction,status) values ($1,$2,'voice',$3,$4,$5,'outbound','completed')", [t, a.product_id, agentId, a.current_version, camp]);
}
const agentRow = async (id: string) => (await pool.query("select status::text as status, current_version, live_version from agents where id=$1", [id])).rows[0];

beforeAll(async () => { tenant = await mkTenant("Approval School"); other = await mkTenant("Other School"); });
// A business has three agent slots; each test starts with all of them free.
beforeEach(async () => { await pool.query("update agents set status='archived' where tenant_id = any($1)", [[tenant, other]]); });
afterAll(async () => { delete process.env.DEMO_TENANT_ID; delete process.env.DEMO_TEAM; await pool.end(); });

describe("test mode", () => {
  it("is given to the business, who can say okay; only the owner makes it live, with no approval needed", async () => {
    const id = await mkAgent();
    await expect(goLive(pool, ctx(tenant), id)).resolves.toBe(1);   // no okay needed
    expect(await agentRow(id)).toMatchObject({ status: "active", live_version: 1 });
    const id2 = await mkAgent();
    await sendAgentForReview(pool, ctx(tenant), id2, "Please try");  // no finished test call needed
    const review = (await latestReview(pool, tenant, { agentId: id2 }))!;
    expect(review).toMatchObject({ status: "waiting", version: 1, teamNote: "Please try" });
    expect((await listAgentCards(pool, tenant)).find(a => a.id === id2)).toMatchObject({ state: "Ready for you to test", needsYou: true });
    await expect(decideReview(pool, ctx(tenant, "viewer"), review.id, "approved", "", false)).rejects.toThrow(/read-only/);
    await expect(decideReview(pool, ctx(other), review.id, "approved", "", false)).rejects.toThrow(/not found/);
    await decideReview(pool, ctx(tenant), review.id, "approved", "", false);
    await expect(decideReview(pool, ctx(tenant), review.id, "changes", "late", false)).rejects.toThrow(/already/);
    expect(await goLive(pool, ctx(tenant), id2)).toBe(1);
    expect((await latestReview(pool, tenant, { agentId: id2 }))!.status).toBe("live");
  });

  it("a change while testing keeps the business testing the new version and asks the okay again; live calls keep the old one", async () => {
    const id = await mkAgent();
    await goLive(pool, ctx(tenant), id);
    await saveAgent(ctx(tenant), id, input({ openingLine: "A new opening line." }));
    expect(await agentRow(id)).toMatchObject({ current_version: 2, live_version: 1 });
    expect((await listCampaignAgents(pool, tenant, [], true)).find(a => a.id === id)!.currentVersion).toBe(1);
    await sendAgentForReview(pool, ctx(tenant), id, "");
    const asked = (await latestReview(pool, tenant, { agentId: id }))!;
    await decideReview(pool, ctx(tenant), asked.id, "approved", "", false);
    await saveAgent(ctx(tenant), id, input({ instructions: "Say something else." }));
    const after = (await latestReview(pool, tenant, { agentId: id }))!;
    expect(after).toMatchObject({ id: asked.id, status: "waiting", version: 3 });
    expect(await goLive(pool, ctx(tenant), id)).toBe(3);
    expect(await agentRow(id)).toMatchObject({ live_version: 3 });
  });

  it("asking for changes needs words, and a team-recorded okay says who said it", async () => {
    const id = await mkAgent();
    await sendAgentForReview(pool, ctx(tenant), id, "");
    const r = (await latestReview(pool, tenant, { agentId: id }))!;
    await expect(decideReview(pool, ctx(tenant), r.id, "changes", "  ", false)).rejects.toThrow(/what to change/);
    await expect(decideReview(pool, ctx(tenant), r.id, "approved", "", true)).rejects.toThrow(/who approved/);
    expect(await decideReview(pool, ctx(tenant), r.id, "approved", "Principal said okay on the phone", true)).toMatchObject({ status: "approved", byTeam: true });
  });

  it("can be taken back from the business", async () => {
    const id = await mkAgent();
    await sendAgentForReview(pool, ctx(tenant), id, "");
    await stopTesting(pool, ctx(tenant), id);
    expect(await inTest(pool, tenant, id)).toBe(false);
  });

  it("only offers businesses the agents that are switched on", async () => {
    const id = await mkAgent(other);
    expect((await listCampaignAgents(pool, other, [], true)).map(a => a.id)).not.toContain(id);
    expect((await listCampaignAgents(pool, other)).map(a => a.id)).toContain(id);
  });
});

describe("free test calls", () => {
  const dir = async (t: string, over: Partial<{ test_limit: number }> = {}) => { await pool.query("update agents set test_limit=$2 where tenant_id=$1", [t, over.test_limit ?? 30]); };
  const answered = async (campaignId: string) => {
    const a = (await pool.query("select agent_id, agent_version from campaigns where id=$1", [campaignId])).rows[0];
    const p = (await pool.query("select product_id from agents where id=$1", [a.agent_id])).rows[0].product_id;
    await pool.query("update campaigns set status='completed' where id=$1", [campaignId]);
    await pool.query("insert into conversations(tenant_id,product_id,channel,agent_id,agent_version,campaign_id,direction,status,duration_sec) values ($1,$2,'voice',$3,$4,$5,'outbound','completed',90)", [tenant, p, a.agent_id, a.agent_version, campaignId]);
  };

  it("only rings the business's own test numbers, at most five, and only while the agent is in test mode", async () => {
    const id = await mkAgent();
    await expect(startClientTest(pool, ctx(tenant), id, "+919876543210")).rejects.toThrow(/not in test mode/);
    await sendAgentForReview(pool, ctx(tenant), id, "");
    await expect(startClientTest(pool, ctx(tenant), id, "+919876543210")).rejects.toThrow(/test numbers/);
    await expect(addTestNumber(pool, ctx(tenant, "viewer"), "Me", "9876543210")).rejects.toThrow(/read-only/);
    await expect(addTestNumber(pool, ctx(tenant), "Me", "12345")).rejects.toThrow(/10-digit/);
    for (let i = 0; i < 5; i++) await addTestNumber(pool, ctx(tenant), `P${i}`, `98765432${10 + i}`);
    await expect(addTestNumber(pool, ctx(tenant), "Six", "9876543299")).rejects.toThrow(/5 test numbers/);
    expect((await listTestNumbers(pool, tenant)).length).toBe(5);
    expect((await listTestNumbers(pool, other)).length).toBe(0);
    await expect(startClientTest(pool, ctx(tenant), id, "+919000000001")).rejects.toThrow(/test numbers/);
  });

  it("are not charged, work with an empty wallet, never reach the contact list and keep out of real results", async () => {
    await pool.query("delete from test_numbers where tenant_id=$1", [tenant]);
    const id = await mkAgent();
    await sendAgentForReview(pool, ctx(tenant), id, "");
    await addTestNumber(pool, ctx(tenant), "Mrs Rao", "9876543210");
    await pool.query("delete from wallets where tenant_id=$1", [tenant]);
    const r = await startClientTest(pool, ctx(tenant), id, "+919876543210");
    const c = (await pool.query("select is_test, test_by, status from campaigns where id=$1", [r.campaignId])).rows[0];
    expect(c).toMatchObject({ is_test: true, test_by: "client" });
    expect((await listCampaigns(pool, tenant)).map(x => x.id)).not.toContain(r.campaignId);
    expect((await pool.query("select count(*)::int n from wallets where tenant_id=$1", [tenant])).rows[0].n).toBe(0);
    const u = await usageOf(pool, tenant, id);
    expect(u).toMatchObject({ limit: 30 });
    expect(u.client.tries).toBe(1);
  });

  it("stop at the limit, count only what the client's calls used, and the owner can add more", async () => {
    await pool.query("delete from test_numbers where tenant_id=$1", [tenant]);
    await pool.query("update campaigns set status='completed' where tenant_id=$1 and is_test", [tenant]);
    const id = await mkAgent();
    await sendAgentForReview(pool, ctx(tenant), id, "");
    await addTestNumber(pool, ctx(tenant), "Mrs Rao", "9876543210");
    await dir(tenant, { test_limit: 2 });
    for (let i = 0; i < 2; i++) { const r = await startClientTest(pool, ctx(tenant), id, "+919876543210"); await answered(r.campaignId); }
    expect((await usageOf(pool, tenant, id)).left).toBe(0);
    await expect(startClientTest(pool, ctx(tenant), id, "+919876543210")).rejects.toThrow(/used/);
    await setTestLimit(pool, ctx(tenant), id, 5);
    const r = await startClientTest(pool, ctx(tenant), id, "+919876543210");
    await expect(startClientTest(pool, ctx(tenant), id, "+919876543210")).rejects.toThrow(/already on its way/);
    await answered(r.campaignId);
    await expect(setTestLimit(pool, ctx(tenant), id, -1)).rejects.toThrow(/0 to 1000/);
    await expect(setTestLimit(pool, ctx(other), id, 5)).rejects.toThrow(/not found/);
    const u = await usageOf(pool, tenant, id);
    expect(u).toMatchObject({ limit: 5, left: 2 });
    expect(u.client.answered).toBe(3);
    expect(u.team.answered).toBe(0);
  });

  it("a campaign called Test call to someone is not a free test call", async () => {
    const id = await mkAgent();
    await testCall(id);
    expect((await testCalls(pool, tenant, id)).length).toBe(0);
    expect((await usageOf(pool, tenant, id)).client.tries).toBe(0);
  });
});

describe("workflow approval", () => {
  it("only an approved published version may be switched on", async () => {
    const w = (await pool.query("insert into workflows(tenant_id,name,enabled,current_version) values ($1,'Thank you',false,0) returning id", [tenant])).rows[0].id as string;
    await expect(sendWorkflowForReview(pool, ctx(tenant), w, "")).rejects.toThrow(/Publish/);
    await pool.query("update workflows set current_version=1 where id=$1", [w]);
    await expect(assertWorkflowApproved(pool, tenant, w)).rejects.toThrow(/not approved/);
    await sendWorkflowForReview(pool, ctx(tenant), w, "");
    await decideReview(pool, ctx(tenant), (await latestReview(pool, tenant, { workflowId: w }))!.id, "approved", "", false);
    await expect(assertWorkflowApproved(pool, tenant, w)).resolves.toBeUndefined();
    await expect(assertWorkflowApproved(pool, other, w)).rejects.toThrow(/not approved/);
    await pool.query("update workflows set current_version=2 where id=$1", [w]);
    await expect(assertWorkflowApproved(pool, tenant, w)).rejects.toThrow(/not approved/);
  });
});

describe("requests and team", () => {
  it("takes a clear request from the business", async () => {
    await expect(createRequest(pool, ctx(tenant), { kind: "calls", goal: "hi" })).rejects.toThrow(/little more/);
    await expect(createRequest(pool, ctx(tenant), { kind: "rocket", goal: "Call parents about fees" })).rejects.toThrow(/Choose/);
    await expect(createRequest(pool, ctx(tenant, "viewer"), { kind: "calls", goal: "Call parents about fees" })).rejects.toThrow(/read-only/);
    await expect(createRequest(pool, ctx(tenant), { kind: "calls", goal: "Call parents about fees", phone: "9876543210" })).resolves.toBeTruthy();
  });

  it("a teammate may build but is not the owner, and only with a confirmed email", async () => {
    const u = { id: randomUUID(), email: "helper@team.test", emailConfirmed: true };
    expect(await loadSession(pool, u)).toBeNull();
    await addTeammate(pool, user, " Helper@Team.test ");
    expect(await loadSession(pool, { ...u, emailConfirmed: false })).toBeNull();
    expect(await loadSession(pool, u)).toMatchObject({ isTeam: true, isPlatformAdmin: false, hasTenant: false });
    expect(await loadSession(pool, u, { impersonateTenant: tenant })).toMatchObject({ tenantId: tenant, isTeam: true, isPlatformAdmin: false });
    await removeTeammate(pool, user, "helper@team.test");
    expect(await loadSession(pool, u, { impersonateTenant: tenant })).toBeNull();
  });
});

describe("a business cannot build, even by calling the server directly", () => {
  it("is refused by the agent, dashboard and workflow actions", async () => {
    process.env.DEMO_TENANT_ID = tenant; process.env.DEMO_TEAM = "0";
    const id = await mkAgent();
    const saved = await agentActions.saveAgentAction(id, input({ openingLine: "Changed by the customer" }));
    expect(saved).toMatchObject({ ok: false, message: TEAM_ONLY });
    expect(await agentActions.applyProposalAction(id, {})).toMatchObject({ ok: false, message: TEAM_ONLY });
    expect(await agentActions.simulateAction(id)).toMatchObject({ ok: false, message: TEAM_ONLY });
    expect(await dashboardActions.renameDashboardAction(randomUUID(), "x")).toMatchObject({ ok: false });
    expect(await workflowActions.saveDraftAction(randomUUID(), "x", {})).toMatchObject({ error: TEAM_ONLY });
    expect((await pool.query("select config->>'openingLine' as o from agent_versions where agent_id=$1", [id])).rows[0].o).not.toContain("customer");
  });
});
