import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { runWidgetQuery, WidgetQueryError } from "@botbricks/dashboards";
import { pool } from "../../src/lib/db";
import { branchAllowed, branchCond, chooseBranch, allowedBranches } from "../../src/lib/auth/branch";
import { createAgent, getAgent, listAgents, saveAgent, pauseAgent, type Ctx as AgentCtx } from "../../src/lib/agents/store";
import { addContact, importContacts } from "../../src/lib/contacts/import";
import { createList, deleteContact, getList, listContacts, listsWithCounts, segmentsByList } from "../../src/lib/contacts/lists";
import { createCampaign, createOnDemandCall, getCampaign, getProgress, listCampaigns, listCampaignAgents, setCampaignStatus, previewCost } from "../../src/lib/campaigns/service";
import type { Ctx } from "../../src/lib/campaigns/common";
import { exportResults, getCallDetail, getResults, resolveScope, updateFollowUp } from "../../src/lib/results/queries";
import { getDashboard, listDashboards, listBranches, validBranch, createDashboard, assertVisible } from "../../src/lib/dashboards/store";

const userId = randomUUID();
let tenant: string, A: string, B: string, C: string;
let agentA: string, agentB: string, agentNone: string;
let listA: string, listB: string, contactB: string;
let campA: string, campB: string, convA: string, convB: string;
let dashA: string, dashB: string, dashAll: string;

const admin = (): Ctx => ({ tenantId: tenant, userId, role: "tenant_admin" });
const only = (...ids: string[]): Ctx & AgentCtx => ({ tenantId: tenant, userId, role: "tenant_admin", branchIds: ids });
const campaignInput = (agentId: string, listId: string, over: Record<string, unknown> = {}) => ({
  name: "Camp", agentId, listId, windowStart: 9, windowEnd: 21, days: [1, 2, 3], maxAttempts: 2, retryGapMinutes: 120, retryOutcomes: ["no_answer"], concurrency: 1, ...over });

async function mkAgent(branch: string | null, name: string) {
  const id = (await pool.query(`insert into agents(tenant_id,product_id,name,status,current_version,branch_id) values ($1,(select id from products where slug='calling'),$2,'active',1,$3) returning id`, [tenant, name, branch])).rows[0].id as string;
  await pool.query("insert into agent_versions(tenant_id,agent_id,version,config) values ($1,$2,1,$3)", [tenant, id, JSON.stringify({ instructions: "x", voiceId: "mock-asha", languages: ["en"], openingLine: "hi", outcomes: [], fields: [] })]);
  return id;
}
async function mkList(branch: string | null, name: string) {
  const id = (await pool.query("insert into contact_lists(tenant_id,name,branch_id) values ($1,$2,$3) returning id", [tenant, name, branch])).rows[0].id as string;
  return id;
}
async function mkContact(list: string, phone: string) {
  return (await pool.query("insert into contacts(tenant_id,list_id,name,phone) values ($1,$2,'Parent',$3) returning id", [tenant, list, phone])).rows[0].id as string;
}
async function mkConv(agent: string, campaign: string | null, branch: string | null, outcome: string) {
  return (await pool.query(`insert into conversations(tenant_id,product_id,channel,agent_id,agent_version,campaign_id,branch_id,direction,status,outcome,duration_sec,started_at)
    values ($1,(select id from products where slug='calling'),'voice',$2,1,$3,$4,'outbound','completed',$5,60,now()) returning id`, [tenant, agent, campaign, branch, outcome])).rows[0].id as string;
}

beforeAll(async () => {
  tenant = (await pool.query("insert into tenants(name) values ('Sloka Schools') returning id")).rows[0].id;
  await pool.query("insert into entitlements(tenant_id,product_id,max_active_agents,max_users,max_concurrent) select $1,id,5,5,5 from products where slug='calling'", [tenant]);
  const br = async (n: string) => (await pool.query("insert into branches(tenant_id,name) values ($1,$2) returning id", [tenant, n])).rows[0].id as string;
  A = await br("Manneguda"); B = await br("Tukkuguda"); C = await br("Vikarabad");
  agentA = await mkAgent(A, "Agent A"); agentB = await mkAgent(B, "Agent B"); agentNone = await mkAgent(null, "Tenant-wide agent");
  listA = await mkList(A, "List A"); listB = await mkList(B, "List B");
  await mkContact(listA, "+919811100001"); contactB = await mkContact(listB, "+919811100002");
  campA = (await createCampaign(pool, admin(), campaignInput(agentA, listA, { branchId: A }))).id;
  campB = (await createCampaign(pool, admin(), campaignInput(agentB, listB, { branchId: B }))).id;
  convA = await mkConv(agentA, campA, A, "Interested");
  convB = await mkConv(agentB, campB, B, "Not interested");
  await mkConv(agentA, campA, A, "Interested");
  dashA = await createDashboard(pool, tenant, userId, { name: "Dash A", branchId: A });
  dashB = await createDashboard(pool, tenant, userId, { name: "Dash B", branchId: B });
  dashAll = await createDashboard(pool, tenant, userId, { name: "Dash all" });
});
afterAll(async () => { await pool.end(); });

describe("branch helper", () => {
  it("empty set means unrestricted; non-empty is strict and hides null branches", () => {
    expect(branchAllowed([], null)).toBe(true);
    expect(branchAllowed(undefined, A)).toBe(true);
    expect(branchAllowed([A], A)).toBe(true);
    expect(branchAllowed([A], B)).toBe(false);
    expect(branchAllowed([A], null)).toBe(false);
  });
  it("branchCond is parameterized and numbered from the caller's params", () => {
    const params: unknown[] = ["t"];
    expect(branchCond([A, B], "x.branch_id", params)).toBe("x.branch_id = any($2::uuid[])");
    expect(params[1]).toEqual([A, B]);
    expect(branchCond([], "x", params)).toBe("true");
    expect(params).toHaveLength(2);
  });
  it("chooseBranch picks / validates for new records", () => {
    expect(chooseBranch([], null)).toEqual({ branchId: null });
    expect(chooseBranch([], B)).toEqual({ branchId: B });
    expect(chooseBranch([A], null)).toEqual({ branchId: A });
    expect("error" in chooseBranch([A, B], null)).toBe(true);
    expect("error" in chooseBranch([A], B)).toBe(true);
    expect(chooseBranch([A, B], B)).toEqual({ branchId: B });
  });
  it("allowedBranches lists only the member's branches", async () => {
    expect((await allowedBranches(pool, tenant, [])).map(b => b.id).sort()).toEqual([A, B, C].sort());
    expect((await allowedBranches(pool, tenant, [A, C])).map(b => b.id).sort()).toEqual([A, C].sort());
  });
});

describe("agents", () => {
  it("restricted members only see and open agents of their branches", async () => {
    expect((await listAgents(tenant, [A])).agents.map(a => a.id)).toEqual([agentA]);
    expect((await listAgents(tenant, [A, B])).agents.map(a => a.id).sort()).toEqual([agentA, agentB].sort());
    expect((await listAgents(tenant, [])).agents).toHaveLength(3);
    expect(await getAgent(tenant, agentB, [A])).toBeNull();
    expect(await getAgent(tenant, agentNone, [A])).toBeNull();
    expect(await getAgent(tenant, agentA, [A])).not.toBeNull();
  });
  it("cannot edit or pause another branch's agent", async () => {
    await expect(pauseAgent(only(A), agentB)).rejects.toThrow(/could not find/);
    await expect(saveAgent(only(A), agentB, { name: "x", job: "j", openingLine: "hi", instructions: "i", languages: ["en"], outcomes: ["a"], voicemail: "hangup", maxDurationSec: 300, knowledgeText: "", fields: [] } as never)).rejects.toThrow(/could not find/);
  });
  it("creating sets/validates branch_id", async () => {
    const id = await createAgent(only(A), {});
    expect((await pool.query("select branch_id from agents where id=$1", [id])).rows[0].branch_id).toBe(A);
    await expect(createAgent(only(A), { branchId: B })).rejects.toThrow(/access to that branch/);
    await expect(createAgent(only(A, B), {})).rejects.toThrow(/Choose which/);
    const id2 = await createAgent(only(A, B), { branchId: B });
    expect((await pool.query("select branch_id from agents where id=$1", [id2])).rows[0].branch_id).toBe(B);
    expect(await getAgent(tenant, id2, [A])).toBeNull();
  });
});

describe("contact lists and contacts", () => {
  it("lists, segments and contacts are branch scoped", async () => {
    expect((await listsWithCounts(pool, tenant, [A])).map(l => l.id)).toEqual([listA]);
    expect(await getList(pool, tenant, listB, [A])).toBeNull();
    expect((await listContacts(pool, tenant, { listId: listB }, [A])).total).toBe(0);
    expect((await listContacts(pool, tenant, { listId: listB }, [B])).total).toBe(1);
    expect(Object.keys(await segmentsByList(pool, tenant, [A])).includes(listB)).toBe(false);
  });
  it("writes outside the member's branches are refused", async () => {
    await expect(createList(pool, only(A), "Nope", [], B)).rejects.toThrow(/access to that branch/);
    const id = await createList(pool, only(A), "Mine");
    expect((await pool.query("select branch_id from contact_lists where id=$1", [id])).rows[0].branch_id).toBe(A);
    await expect(addContact(pool, only(A), listB, "X", "9811100009")).rejects.toThrow(/not found/);
    await expect(importContacts(pool, only(A), { listId: listB, rows: [{ name: "X", phone: "9811100010" }] })).rejects.toThrow(/not found/);
    await expect(deleteContact(pool, only(A), contactB)).rejects.toThrow(/not found/);
    const r = await importContacts(pool, only(A), { newListName: "Imported", rows: [{ name: "Y", phone: "9811100011" }] });
    expect((await pool.query("select branch_id from contact_lists where id=$1", [r.listId])).rows[0].branch_id).toBe(A);
  });
});

describe("campaigns", () => {
  it("lists and opens only the member's branch campaigns", async () => {
    expect((await listCampaigns(pool, tenant, [A])).map(c => c.id)).toContain(campA);
    expect((await listCampaigns(pool, tenant, [A])).map(c => c.id)).not.toContain(campB);
    expect(await getCampaign(pool, tenant, campB, [A])).toBeNull();
    expect(await getProgress(pool, tenant, campB, [A])).toBeNull();
    expect(await getProgress(pool, tenant, campA, [A])).not.toBeNull();
    const ca = (await listCampaignAgents(pool, tenant, [A])).map(a => a.id); expect(ca).toContain(agentA); expect(ca).not.toContain(agentB); expect(ca).not.toContain(agentNone);
  });
  it("cannot create with another branch's agent/list, and the branch is set for them", async () => {
    await expect(createCampaign(pool, only(A), campaignInput(agentB, listA))).rejects.toThrow(/agent was not found/);
    await expect(createCampaign(pool, only(A), campaignInput(agentA, listB))).rejects.toThrow(/list was not found/);
    await expect(createCampaign(pool, only(A), campaignInput(agentA, listA, { branchId: B }))).rejects.toThrow(/access to that branch/);
    const ok = await createCampaign(pool, only(A), campaignInput(agentA, listA));
    expect((await pool.query("select branch_id from campaigns where id=$1", [ok.id])).rows[0].branch_id).toBe(A);
    await expect(previewCost(pool, tenant, { listId: listB, expectedMinutes: 2 }, [A])).rejects.toThrow(/not found/);
  });
  it("cannot start/stop another branch's campaign", async () => {
    await expect(setCampaignStatus(pool, only(A), campB, "stop")).rejects.toThrow(/not found/);
  });
  it("on-demand calls are created inside the member's branch", async () => {
    await expect(createOnDemandCall(pool, only(A), { agentId: agentB, name: "X", phone: "9811100020" })).rejects.toThrow();
  });
});

describe("results and exports", () => {
  it("scope resolution refuses other branches' agents and campaigns", async () => {
    expect(await resolveScope(pool, tenant, { agentId: agentB }, [A])).toBeNull();
    expect(await resolveScope(pool, tenant, { campaignId: campB }, [A])).toBeNull();
    expect(await resolveScope(pool, tenant, { agentId: agentB }, [])).not.toBeNull();
    await expect(getResults(pool, tenant, { agentId: agentB }, {}, {}, [A])).rejects.toThrow(/could not find/);
  });
  it("results only contain calls of the member's branches (even within an accessible agent)", async () => {
    // a call of agent A that was routed to branch B is hidden from a branch-A member
    const stray = await mkConv(agentA, null, B, "Interested");
    const mine = await getResults(pool, tenant, { agentId: agentA }, {}, {}, [A]);
    expect(mine.rows.every(r => r.conversationId !== stray)).toBe(true);
    expect(mine.total).toBeGreaterThan(0);
    const all = await getResults(pool, tenant, { agentId: agentA }, {}, {}, []);
    expect(all.rows.some(r => r.conversationId === stray)).toBe(true);
  });
  it("exports are refused for another branch and allowed for own", async () => {
    await pool.query("update tenants set exports_enabled=true where id=$1", [tenant]);
    await expect(exportResults(pool, only(A), { campaignId: campB }, {}, "csv")).rejects.toThrow(/could not find/);
    const out = await exportResults(pool, only(A), { campaignId: campA }, {}, "csv");
    expect(out.body.toString()).not.toMatch(/Not interested/);
  });
  it("call detail and follow-ups respect the branch", async () => {
    expect(await getCallDetail(pool, tenant, convB, [A])).toBeNull();
    expect(await getCallDetail(pool, tenant, convA, [A])).not.toBeNull();
    await expect(updateFollowUp(pool, only(A), convB, { actioned: true })).rejects.toThrow(/not found/);
  });
});

describe("dashboards", () => {
  it("runWidgetQuery applies the branch filter server-side", async () => {
    const cfg = { type: "kpi", title: "calls", source: { kind: "tenant" }, metric: "count_calls", groupBy: "none", filters: [], dateRange: { preset: "30d" } };
    const all = await runWidgetQuery(pool, tenant, cfg);
    const onlyA = await runWidgetQuery(pool, tenant, cfg, { branchIds: [A] });
    const onlyB = await runWidgetQuery(pool, tenant, cfg, { branchIds: [B] });
    expect(Number(all.value)).toBeGreaterThanOrEqual(Number(onlyA.value) + Number(onlyB.value));
    expect(Number(onlyA.value)).toBe(2);
    expect(Number(onlyB.value)).toBeGreaterThanOrEqual(1);
    // a data filter cannot widen the scope back out
    const sneaky = await runWidgetQuery(pool, tenant, { ...cfg, filters: [{ field: "branch_id", op: "eq", value: B }] }, { branchIds: [A] });
    expect(Number(sneaky.value ?? 0)).toBe(0);
    // an explicit branch selector must be inside the member's set
    await expect(runWidgetQuery(pool, tenant, cfg, { branchIds: [A], scope: { branchId: B } })).rejects.toBeInstanceOf(WidgetQueryError);
    const sel = await runWidgetQuery(pool, tenant, cfg, { branchIds: [A, B], scope: { branchId: A } });
    expect(Number(sel.value)).toBe(2);
  });
  it("hides other branches' dashboards and selectors", async () => {
    const ids = (await listDashboards(pool, tenant, [A])).map(d => d.id);
    expect(ids).toContain(dashA); expect(ids).toContain(dashAll); expect(ids).not.toContain(dashB);
    expect(await getDashboard(pool, tenant, dashB, [A])).toBeNull();
    await expect(assertVisible(pool, tenant, dashB, [A])).rejects.toThrow(/not found/);
    expect((await listBranches(pool, tenant, [A, C])).map(b => b.id).sort()).toEqual([A, C].sort());
    expect(await validBranch(pool, tenant, B, [A])).toBeUndefined();
    expect(await validBranch(pool, tenant, A, [A])).toBe(A);
    await expect(createDashboard(pool, tenant, userId, { name: "x", branchId: B }, [A])).rejects.toThrow(/not found/);
    await expect(createDashboard(pool, tenant, userId, { name: "x", agentId: agentB }, [A])).rejects.toThrow(/not found/);
  });
});
