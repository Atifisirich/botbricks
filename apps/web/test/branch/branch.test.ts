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
import { createApiKey, listApiKeys, revokeApiKey, verifyApiKey } from "../../src/lib/integrations";
import { addDnc, listTenantDnc, removeDnc } from "../../src/lib/contacts/dnc";
import { loadDncSets } from "../../src/lib/contacts/import";
import { createReport, deleteReport, eligibleRecipients, listReports } from "../../src/lib/dashboards/reports";
import { selectDueReports, canSeeDashboard } from "@botbricks/dashboards";
import { GET as apiAgents } from "../../src/app/api/v1/agents/route";
import { GET as apiConversations } from "../../src/app/api/v1/conversations/route";
import { GET as apiConversation } from "../../src/app/api/v1/conversations/[id]/route";
import { GET as apiResults } from "../../src/app/api/v1/results/route";
import { GET as apiContacts, POST as apiAddContact } from "../../src/app/api/v1/contacts/route";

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
    // All three agent slots are taken by the fixtures, so free two for this test only.
    const slots = [agentB, agentNone];
    await pool.query("update agents set status='archived' where id = any($1)", [slots]);
    const id = await createAgent(only(A), {});
    expect((await pool.query("select branch_id from agents where id=$1", [id])).rows[0].branch_id).toBe(A);
    await expect(createAgent(only(A), { branchId: B })).rejects.toThrow(/access to that branch/);
    await expect(createAgent(only(A, B), {})).rejects.toThrow(/Choose which/);
    const id2 = await createAgent(only(A, B), { branchId: B });
    expect((await pool.query("select branch_id from agents where id=$1", [id2])).rows[0].branch_id).toBe(B);
    expect(await getAgent(tenant, id2, [A])).toBeNull();
    await pool.query("update agents set status='archived' where id = any($1)", [[id, id2]]);
    await pool.query("update agents set status='active' where id = any($1)", [slots]);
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

describe("public API keys", () => {
  const call = (h: (r: Request, c?: any) => Promise<Response>, key: string, path: string, init: RequestInit = {}, c?: any) =>
    h(new Request(`http://x/api/v1/${path}`, { ...init, headers: { authorization: `Bearer ${key}`, "content-type": "application/json" } }), c);
  let keyAll: string, keyA: string;
  beforeAll(async () => {
    keyAll = (await createApiKey(pool, admin(), "all")).key;
    keyA = (await createApiKey(pool, admin(), "A only", [A])).key;
  });
  it("keys remember their branches; restricted admins cannot make wider keys", async () => {
    expect((await verifyApiKey(pool, keyAll))!.branchIds).toEqual([]);
    expect((await verifyApiKey(pool, keyA))!.branchIds).toEqual([A]);
    await expect(createApiKey(pool, only(A), "x", [B])).rejects.toThrow(/access to that branch/);
    const k = await createApiKey(pool, only(A, B), "mine");
    expect((await verifyApiKey(pool, k.key))!.branchIds.sort()).toEqual([A, B].sort());
    await expect(createApiKey(pool, admin(), "bad", [randomUUID()])).rejects.toThrow(/branch was not found/);
    const seenByA = (await listApiKeys(pool, tenant, [A])).map(x => x.name);
    expect(seenByA).toContain("A only"); expect(seenByA).not.toContain("all"); expect(seenByA).not.toContain("mine");
    const allKeyId = (await verifyApiKey(pool, keyAll))!.keyId;
    await expect(revokeApiKey(pool, only(A), allKeyId)).rejects.toThrow(/not found/);
  });
  it("agents, conversations, results and contacts are filtered by the key's branches", async () => {
    const ids = async (h: any, key: string, path: string, f = "id") => ((await (await call(h, key, path)).json()).data as any[]).map(x => x[f]);
    const ag = await ids(apiAgents, keyA, "agents");
    expect(ag).toContain(agentA); expect(ag).not.toContain(agentB); expect(ag).not.toContain(agentNone);
    expect(await ids(apiAgents, keyAll, "agents")).toContain(agentNone);
    const cv = await ids(apiConversations, keyA, "conversations");
    expect(cv).toContain(convA); expect(cv).not.toContain(convB);
    expect(await ids(apiConversations, keyAll, "conversations")).toContain(convB);
    expect((await call(apiConversation, keyA, `conversations/${convB}`, {}, { params: Promise.resolve({ id: convB }) })).status).toBe(404);
    expect((await call(apiConversation, keyA, `conversations/${convA}`, {}, { params: Promise.resolve({ id: convA }) })).status).toBe(200);
    await pool.query("insert into extracted_results(tenant_id,conversation_id,agent_id,\"values\") values ($1,$2,$3,'{}'),($1,$4,$5,'{}') on conflict do nothing", [tenant, convA, agentA, convB, agentB]);
    const rs = await ids(apiResults, keyA, "results", "conversation_id");
    expect(rs).toContain(convA); expect(rs).not.toContain(convB);
    const ct = ((await (await call(apiContacts, keyA, "contacts")).json()).data as any[]).map(x => x.list_id);
    expect(ct.length).toBeGreaterThan(0); expect(ct.every((l: string) => l !== listB)).toBe(true);
  });
  it("contacts created through a restricted key land in its branch", async () => {
    const post = (key: string, body: object) => call(apiAddContact, key, "contacts", { method: "POST", body: JSON.stringify(body) });
    expect((await post(keyA, { name: "X", phone: "9811100031", list_id: listB })).status).toBe(404);
    const ok = await post(keyA, { name: "Y", phone: "9811100032", list_name: "From API" });
    expect(ok.status).toBe(201);
    const listId = (await ok.json()).data.list_id;
    expect((await pool.query("select branch_id from contact_lists where id=$1", [listId])).rows[0].branch_id).toBe(A);
    const k2 = (await createApiKey(pool, admin(), "A and B", [A, B])).key;
    expect((await post(k2, { name: "Z", phone: "9811100033" })).status).toBe(422);
    expect((await post(k2, { name: "Z", phone: "9811100033", branch_id: C })).status).toBe(422);
    expect((await post(k2, { name: "Z", phone: "9811100033", branch_id: B })).status).toBe(201);
  });
});

describe("do-not-contact list", () => {
  it("restricted members see and remove only their branches' entries, but blocking stays tenant-wide", async () => {
    await addDnc(pool, only(A), "9811100041");
    await addDnc(pool, only(B), "9811100042");
    await addDnc(pool, admin(), "9811100043");
    await expect(addDnc(pool, only(A, B), "9811100044")).rejects.toThrow(/Choose which/);
    await expect(addDnc(pool, only(A), "9811100044", "", B)).rejects.toThrow(/access to that branch/);
    const seenA = (await listTenantDnc(pool, tenant, { branchIds: [A] })).rows.map(r => r.phone);
    expect(seenA).toEqual(["+919811100041"]);
    expect((await listTenantDnc(pool, tenant, { branchIds: [] })).total).toBeGreaterThanOrEqual(3);
    const entryB = (await pool.query("select id from dnc_entries where tenant_id=$1 and phone='+919811100042'", [tenant])).rows[0].id;
    await expect(removeDnc(pool, only(A), entryB)).rejects.toThrow(/not found/);
    const dnc = await loadDncSets(pool, tenant);
    for (const p of ["+919811100041", "+919811100042", "+919811100043"]) expect(dnc.tenant.has(p)).toBe(true);
    await expect(createOnDemandCall(pool, only(A), { agentId: agentA, name: "X", phone: "9811100042" })).rejects.toThrow(/do-not-contact/);
  });
});

describe("scheduled reports", () => {
  const memberA = randomUUID(), memberAll = randomUUID(), memberB = randomUUID();
  beforeAll(async () => {
    for (const [id, branches, email] of [[memberA, [A], "a@x.in"], [memberAll, [], "all@x.in"], [memberB, [B], "b@x.in"]] as const) {
      await pool.query("insert into profiles(user_id,email,full_name) values ($1,$2,$2)", [id, email]);
      await pool.query("insert into memberships(tenant_id,user_id,role,branch_ids) values ($1,$2,'agent_manager',$3)", [tenant, id, branches]);
    }
  });
  it("visibility rule matches the dashboard list", () => {
    expect(canSeeDashboard([], B, null, false)).toBe(true);
    expect(canSeeDashboard([A], null, null, false)).toBe(true);
    expect(canSeeDashboard([A], B, null, false)).toBe(false);
    expect(canSeeDashboard([A], null, B, true)).toBe(false);
  });
  it("only members who can see the dashboard can be recipients", async () => {
    const forA = (await eligibleRecipients(pool, tenant, dashA)).map(r => r.userId);
    expect(forA).toContain(memberA); expect(forA).toContain(memberAll); expect(forA).not.toContain(memberB);
    await expect(createReport(pool, admin(), dashA, "weekly", [memberB])).rejects.toThrow(/cannot see/);
    await expect(createReport(pool, only(A), dashB, "weekly", [memberA])).rejects.toThrow(/not found/);
    await expect(createReport(pool, admin(), dashA, "hourly", [memberA])).rejects.toThrow(/daily or weekly/);
    await expect(createReport(pool, { ...admin(), role: "viewer" }, dashA, "weekly", [memberA])).rejects.toThrow(/read-only/);
    const id = await createReport(pool, admin(), dashAll, "daily", [memberA, memberAll, memberB]);
    expect((await listReports(pool, tenant, dashAll))[0]!.recipients).toHaveLength(3);
    const due = (await selectDueReports(pool, new Date("2026-12-04T06:00:00Z"))).find(r => r.reportId === id)!;
    expect(due.recipients.find(r => r.userId === memberA)!.branchIds).toEqual([A]);
    await expect(deleteReport(pool, only(B), (await createReport(pool, admin(), dashA, "weekly", [memberA])))).rejects.toThrow(/not found/);
    await deleteReport(pool, admin(), id);
    expect(await listReports(pool, tenant, dashAll)).toHaveLength(0);
  });
  it("a recipient whose access no longer covers the dashboard is dropped at send time", async () => {
    const id = await createReport(pool, admin(), dashA, "daily", [memberA]);
    await pool.query("update memberships set branch_ids=$1 where tenant_id=$2 and user_id=$3", [[B], tenant, memberA]);
    const due = (await selectDueReports(pool, new Date("2026-12-04T06:00:00Z"))).find(r => r.reportId === id)!;
    expect(due.recipients).toHaveLength(0);
  });
});
