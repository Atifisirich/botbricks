/** The platform team builds; the business asks, approves and uses. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { pool } from "../../src/lib/db";
import { createAgent, saveAgent, type Ctx } from "../../src/lib/agents/store";
import type { AgentInput } from "../../src/lib/agents/schema";
import { listCampaignAgents } from "../../src/lib/campaigns/service";
import { addTeammate, assertWorkflowApproved, createRequest, decideReview, goLive, latestReview, removeTeammate, sendAgentForReview, sendWorkflowForReview, waitingForBusiness, TEAM_ONLY } from "../../src/lib/studio";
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

describe("agent approval", () => {
  it("goes: test call, send, approve, live; later edits do not reach real calls until approved", async () => {
    const id = await mkAgent();
    await expect(sendAgentForReview(pool, ctx(tenant), id, "")).rejects.toThrow(/test call/);
    await testCall(id);
    await expect(goLive(pool, ctx(tenant), id)).rejects.toThrow(/not approved/);
    await sendAgentForReview(pool, ctx(tenant), id, "Please listen");
    const review = (await latestReview(pool, tenant, { agentId: id }))!;
    expect(review).toMatchObject({ status: "waiting", version: 1, teamNote: "Please listen" });
    expect((await waitingForBusiness(pool, tenant)).map(w => w.targetId)).toContain(id);
    expect((await listAgentCards(pool, tenant)).find(a => a.id === id)).toMatchObject({ state: "Needs your approval", needsYou: true });

    await expect(decideReview(pool, ctx(tenant, "viewer"), review.id, "approved", "", false)).rejects.toThrow(/read-only/);
    await expect(decideReview(pool, ctx(other), review.id, "approved", "", false)).rejects.toThrow(/not found/);
    await decideReview(pool, ctx(tenant), review.id, "approved", "", false);
    await expect(decideReview(pool, ctx(tenant), review.id, "changes", "late", false)).rejects.toThrow(/already/);
    expect(await goLive(pool, ctx(tenant), id)).toBe(1);
    expect(await agentRow(id)).toMatchObject({ status: "active", current_version: 1, live_version: 1 });

    await saveAgent(ctx(tenant), id, input({ openingLine: "A new opening line." }));
    expect(await agentRow(id)).toMatchObject({ current_version: 2, live_version: 1 });
    const offered = (await listCampaignAgents(pool, tenant, [], true)).find(a => a.id === id)!;
    expect(offered.currentVersion).toBe(1);

    await testCall(id);
    await sendAgentForReview(pool, ctx(tenant), id, "");
    await decideReview(pool, ctx(tenant), (await latestReview(pool, tenant, { agentId: id }))!.id, "approved", "", false);
    expect(await goLive(pool, ctx(tenant), id)).toBe(2);
    expect(await agentRow(id)).toMatchObject({ status: "active", live_version: 2 });
  });

  it("a change made while the business is deciding withdraws the question and needs a new test call", async () => {
    const id = await mkAgent();
    await testCall(id);
    await sendAgentForReview(pool, ctx(tenant), id, "");
    const asked = (await latestReview(pool, tenant, { agentId: id }))!;
    await saveAgent(ctx(tenant), id, input({ instructions: "Say something else." }));
    expect((await agentRow(id)).current_version).toBe(2);
    await expect(decideReview(pool, ctx(tenant), asked.id, "approved", "", false)).rejects.toThrow(/replaced/);
    await expect(sendAgentForReview(pool, ctx(tenant), id, "")).rejects.toThrow(/test call/);
  });

  it("asking for changes needs words, and a team-recorded approval says who approved", async () => {
    const id = await mkAgent();
    await testCall(id);
    await sendAgentForReview(pool, ctx(tenant), id, "");
    const r = (await latestReview(pool, tenant, { agentId: id }))!;
    await expect(decideReview(pool, ctx(tenant), r.id, "changes", "  ", false)).rejects.toThrow(/what to change/);
    await expect(decideReview(pool, ctx(tenant), r.id, "approved", "", true)).rejects.toThrow(/who approved/);
    const done = await decideReview(pool, ctx(tenant), r.id, "approved", "Principal approved on the phone", true);
    expect(done).toMatchObject({ status: "approved", byTeam: true });
  });

  it("only offers businesses the agents that are switched on", async () => {
    const id = await mkAgent(other);
    expect((await listCampaignAgents(pool, other, [], true)).map(a => a.id)).not.toContain(id);
    expect((await listCampaignAgents(pool, other)).map(a => a.id)).toContain(id);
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
