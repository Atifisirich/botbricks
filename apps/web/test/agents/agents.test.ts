import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { pool } from "../../src/lib/db";
import { AppError, ensureDisclosure, isDisclosed, normalizeAgentInput, slugifyKey, type AgentInput } from "../../src/lib/agents/schema";
import { activateAgent, addKnowledgeDoc, createAgent, getAgent, listAgents, listTemplates, pauseAgent, removeAgent, saveAgent, type Ctx } from "../../src/lib/agents/store";
import { simulateCall } from "../../src/lib/agents/simulate";
import { extractDocumentText } from "../../src/lib/agents/extract";

let tenantA: string, tenantB: string, tenantC: string;
const user = randomUUID();
const ctx = (tenantId: string, role: Ctx["role"] = "tenant_admin"): Ctx => ({ tenantId, userId: user, role });

const valid = (over: Partial<AgentInput> = {}): AgentInput => ({
  name: "Admissions caller", job: "Follow up enquiries", description: "d", voiceId: "mock-asha", languages: ["en", "hi"],
  openingLine: "Hi, do you still want to visit our campus?", instructions: "Ask about grade and visit date.", knowledgeText: "Fees are 10000.",
  fields: [{ key: "grade", label: "Grade", type: "text", required: false }], outcomes: ["Interested", "Not interested"], transferNumber: "98765 43210", voicemail: "hangup", maxDurationSec: 300, ...over,
});

async function mkTenant(name: string, maxActive: number, category?: string) {
  const id = (await pool.query("insert into tenants(name,category_id) values ($1,(select id from business_categories where slug=$2)) returning id", [name, category ?? null])).rows[0].id as string;
  await pool.query("insert into entitlements(tenant_id,product_id,max_active_agents,max_users,max_concurrent) select $1,id,$2,5,5 from products where slug='calling'", [id, maxActive]);
  return id;
}

beforeAll(async () => {
  tenantA = await mkTenant("Sunrise School", 2, "edu_school");
  tenantB = await mkTenant("Other Biz", 1, "healthcare");
  tenantC = await mkTenant("No Plan Co", 0);
  await pool.query("delete from entitlements where tenant_id=$1", [tenantC]);
});
afterAll(async () => { await pool.end(); });
// A business has three agent slots; each test starts with all of them free.
beforeEach(async () => { await pool.query("update agents set status='archived' where tenant_id = any($1)", [[tenantA, tenantB]]); });

describe("opening line", () => {
  it("keeps the business's own words and adds only the recording notice", () => {
    const n = normalizeAgentInput(valid({ openingLine: "Hi, is this Ravi?" }), { businessName: "Sunrise School", providerLanguages: ["en", "hi"] });
    expect(n.config.openingLine).toBe("Hi, is this Ravi? This call may be recorded.");
  });
  it("is never empty", () => {
    const n = normalizeAgentInput(valid({ openingLine: "" }), { businessName: "X", providerLanguages: ["en"] });
    expect(n.config.openingLine).toMatch(/^Hello, this is a call from X\./);
  });
  it("does not double-disclose the template wording 'automated AI assistant'", () => {
    const line = "Hello, this is an automated AI assistant calling on behalf of X. This call may be recorded.";
    expect(ensureDisclosure(line, "X")).toBe(line);
  });
  it("is saved as written, with the recording notice", async () => {
    const id = await createAgent(ctx(tenantA), {});
    await saveAgent(ctx(tenantA), id, valid({ openingLine: "Hi there, quick question." }));
    const a = await getAgent(tenantA, id);
    expect(a!.config.openingLine).toBe("Hi there, quick question. This call may be recorded.");
  });
});

describe("field and input validation", () => {
  const ctxN = { businessName: "X", providerLanguages: ["en", "hi", "te", "kn", "ta"] };
  it.each(["Bad Key", "1abc", "has-dash", "", "a".repeat(65), "UPPER"])("rejects key %j", key => {
    expect(() => normalizeAgentInput(valid({ fields: [{ key, label: "L", type: "text", required: false }] }), ctxN)).toThrow(AppError);
  });
  it.each(["a", "_x", "preferred_visit_date", "a".repeat(64)])("accepts key %j", key => {
    expect(normalizeAgentInput(valid({ fields: [{ key, label: "L", type: "text", required: false }] }), ctxN).config.fields).toHaveLength(1);
  });
  it("rejects duplicate keys and choice without options, with plain messages", () => {
    expect(() => normalizeAgentInput(valid({ fields: [{ key: "a", label: "A", type: "text", required: false }, { key: "a", label: "B", type: "text", required: false }] }), ctxN)).toThrow(/own key/);
    expect(() => normalizeAgentInput(valid({ fields: [{ key: "c", label: "Pick", type: "choice", options: ["one"], required: false }] }), ctxN)).toThrow(/at least two options/);
  });
  it("rejects unknown field types", () => {
    expect(() => normalizeAgentInput(valid({ fields: [{ key: "a", label: "A", type: "bogus" as never, required: false }] }), ctxN)).toThrow(AppError);
  });
  it("normalises the transfer number to E.164 and rejects bad ones", () => {
    expect(normalizeAgentInput(valid(), ctxN).config.transferNumber).toBe("+919876543210");
    expect(() => normalizeAgentInput(valid({ transferNumber: "12345" }), ctxN)).toThrow(/transfer number/);
  });
  it("allows Urdu only if the provider supports it", () => {
    expect(() => normalizeAgentInput(valid({ languages: ["ur"] }), ctxN)).toThrow(/Urdu/);
    expect(normalizeAgentInput(valid({ languages: ["ur"] }), { ...ctxN, providerLanguages: ["ur"] }).config.languages).toEqual(["ur"]);
  });
  it("requires a name, a language, and a sane max duration", () => {
    expect(() => normalizeAgentInput(valid({ name: " " }), ctxN)).toThrow(/name/i);
    expect(() => normalizeAgentInput(valid({ languages: [] }), ctxN)).toThrow(/language/i);
    expect(() => normalizeAgentInput(valid({ maxDurationSec: 5 }), ctxN)).toThrow(/at least/);
  });
  it("slugifyKey always yields a valid key", () => {
    for (const l of ["Preferred visit date", "1st choice", "ठीक है", "  "]) expect(slugifyKey(l)).toMatch(/^[a-z_][a-z0-9_]{0,63}$/);
  });
  it("the database also refuses an invalid key", async () => {
    const id = await createAgent(ctx(tenantA), {});
    await expect(pool.query("insert into collect_fields(tenant_id,agent_id,key,label,type) values ($1,$2,'Bad Key','x','text')", [tenantA, id])).rejects.toThrow();
  });
});

describe("activation limit", () => {
  it("counts only active agents, not drafts, and enforces the pack limit", async () => {
    const [a1, a2, a3] = [await createAgent(ctx(tenantA), {}), await createAgent(ctx(tenantA), {}), await createAgent(ctx(tenantA), {})];
    for (const id of [a1, a2, a3]) await saveAgent(ctx(tenantA), id, valid({ name: "Agent " + id.slice(0, 4) }));
    await pauseAgent(ctx(tenantA), a1); // no-op on draft
    const before = (await listAgents(tenantA)).activeCount;
    await activateAgent(ctx(tenantA), a1);
    await activateAgent(ctx(tenantA), a2);
    await expect(activateAgent(ctx(tenantA), a3)).rejects.toThrow(/allows 2 active/);
    const l = await listAgents(tenantA);
    expect(l.activeCount).toBe(before + 2);
    expect(l.maxActive).toBe(2);
    expect((await getAgent(tenantA, a3))!.status).toBe("draft");
    await pauseAgent(ctx(tenantA), a1);
    await activateAgent(ctx(tenantA), a3); // freed a slot
    expect((await getAgent(tenantA, a1))!.status).toBe("paused");
  });
  it("is race-safe: parallel activations never exceed the limit", async () => {
    const t = await mkTenant("Race Co", 1);
    const ids = await Promise.all([1, 2, 3].map(() => createAgent(ctx(t), {})));
    for (const id of ids) await saveAgent(ctx(t), id, valid());
    const res = await Promise.allSettled(ids.map(id => activateAgent(ctx(t), id)));
    expect(res.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect((await listAgents(t)).activeCount).toBe(1);
  });
  it("refuses to activate an agent without a voice or instructions", async () => {
    const id = await createAgent(ctx(tenantB), {});
    await expect(activateAgent(ctx(tenantB), id)).rejects.toThrow(/voice/i);
  });
  it("refuses when the tenant has no plan or the plan expired", async () => {
    const id = await createAgent(ctx(tenantC), {});
    await saveAgent(ctx(tenantC), id, valid());
    await expect(activateAgent(ctx(tenantC), id)).rejects.toThrow(/no active Calling Agents plan/);
    const t = await mkTenant("Expired Co", 3);
    await pool.query("update entitlements set expires_at = now() - interval '1 day' where tenant_id=$1", [t]);
    const id2 = await createAgent(ctx(t), {});
    await saveAgent(ctx(t), id2, valid());
    await expect(activateAgent(ctx(t), id2)).rejects.toThrow(/expired/i);
  });
  it("viewers cannot activate, pause, create or save", async () => {
    const v = ctx(tenantA, "viewer");
    await expect(createAgent(v, {})).rejects.toThrow(/read-only/);
    const id = await createAgent(ctx(tenantA), {});
    await expect(saveAgent(v, id, valid())).rejects.toThrow(/read-only/);
    await expect(activateAgent(v, id)).rejects.toThrow(/read-only/);
    await expect(pauseAgent(v, id)).rejects.toThrow(/read-only/);
    await expect(simulateCall(v, id)).rejects.toThrow(/read-only/);
  });
});

describe("versioning", () => {
  it("edits a draft in place (no new version)", async () => {
    const id = await createAgent(ctx(tenantB), {});
    const r1 = await saveAgent(ctx(tenantB), id, valid({ name: "v1" }));
    const r2 = await saveAgent(ctx(tenantB), id, valid({ name: "v1b" }));
    expect(r1).toMatchObject({ version: 1, newVersion: false });
    expect(r2).toMatchObject({ version: 1, newVersion: false });
    expect((await getAgent(tenantB, id))!.versions).toHaveLength(1);
  });
  it("editing an active agent writes a new version, bumps current_version and leaves old config + campaign pinning intact", async () => {
    const t = await mkTenant("Version Co", 2);
    const id = await createAgent(ctx(t), {});
    await saveAgent(ctx(t), id, valid({ instructions: "Original script" }));
    await activateAgent(ctx(t), id);
    const list = (await pool.query("insert into contact_lists(tenant_id,name) values ($1,'L') returning id", [t])).rows[0].id;
    const camp = (await pool.query("insert into campaigns(tenant_id,agent_id,agent_version,list_id,name) values ($1,$2,1,$3,'C') returning id", [t, id, list])).rows[0].id;
    const r = await saveAgent(ctx(t), id, valid({ instructions: "Edited script", name: "Renamed" }));
    expect(r).toMatchObject({ version: 2, newVersion: true });
    const a = await getAgent(t, id);
    expect(a!.currentVersion).toBe(2);
    expect(a!.config.instructions).toBe("Edited script");
    expect(a!.status).toBe("active");
    const v1 = (await pool.query("select config from agent_versions where agent_id=$1 and version=1", [id])).rows[0].config;
    expect(v1.instructions).toBe("Original script");
    expect((await pool.query("select agent_version from campaigns where id=$1", [camp])).rows[0].agent_version).toBe(1);
    expect((await getAgent(t, id))!.versions.map(v => v.version)).toEqual([2, 1]);
    // paused agents are versioned too (campaigns may still reference them)
    await pauseAgent(ctx(t), id);
    expect((await saveAgent(ctx(t), id, valid({ instructions: "Third" }))).version).toBe(3);
  });
});

describe("templates, knowledge, simulation", () => {
  it("lists the tenant's category first and still offers every other category", async () => {
    const t = await listTemplates(tenantA);
    expect(t.mine.length).toBeGreaterThan(0);
    expect(t.mine.every(x => x.categoryName?.startsWith("Education – School"))).toBe(true);
    expect(t.others.length).toBeGreaterThan(0);
    const other = t.others[0]!;
    const id = await createAgent(ctx(tenantA), { templateId: other.id });
    const a = await getAgent(tenantA, id);
    expect(a!.status).toBe("draft");
    expect(isDisclosed(a!.config.openingLine)).toBe(true);
    expect(a!.config.openingLine).not.toContain("{{business_name}}");
  });
  it("creating from a template copies its fields", async () => {
    const t = await listTemplates(tenantA);
    const id = await createAgent(ctx(tenantA), { templateId: t.mine[0]!.id });
    expect((await getAgent(tenantA, id))!.fields.length).toBeGreaterThan(0);
  });
  it("stores typed and uploaded knowledge separately", async () => {
    const id = await createAgent(ctx(tenantA), {});
    await saveAgent(ctx(tenantA), id, valid({ knowledgeText: "Typed facts" }));
    await addKnowledgeDoc(ctx(tenantA), id, "faq.txt", "Uploaded facts");
    await saveAgent(ctx(tenantA), id, valid({ knowledgeText: "Typed facts 2" }));
    const a = await getAgent(tenantA, id);
    expect(a!.knowledgeText).toBe("Typed facts 2");
    expect(a!.knowledgeDocs.map(d => d.title)).toEqual(["faq.txt"]);
  });
  it("extracts text from txt, rejects junk, and wraps PDF/DOCX errors in plain English", async () => {
    expect(await extractDocumentText(new TextEncoder().encode("Hello\r\n\r\n\r\n\r\nWorld"), "a.txt")).toBe("Hello\n\nWorld");
    await expect(extractDocumentText(new Uint8Array(), "a.txt")).rejects.toThrow(/empty/);
    await expect(extractDocumentText(new TextEncoder().encode("x"), "a.exe")).rejects.toThrow(/Only PDF/);
    await expect(extractDocumentText(new TextEncoder().encode("not a pdf"), "a.pdf")).rejects.toThrow(/not a valid PDF/);
    await expect(extractDocumentText(new TextEncoder().encode("not a docx"), "a.docx")).rejects.toThrow(/not a valid DOCX/);
  });
  it("simulates a call on the mock provider with a transcript and extracted fields", async () => {
    const id = await createAgent(ctx(tenantA), {});
    await saveAgent(ctx(tenantA), id, valid({ fields: [{ key: "interested", label: "Interested", type: "yes_no", required: false }, { key: "grade", label: "Grade", type: "choice", options: ["1", "2"], required: false }] }));
    const r = await simulateCall(ctx(tenantA), id);
    expect(r.status).toBe("completed");
    expect(r.turns.length).toBeGreaterThan(1);
    expect(r.extracted.map(e => e.key)).toEqual(["interested", "grade"]);
    expect(r.extracted[0]!.label).toBe("Interested");
  });
});

describe("tenant isolation", () => {
  it("tenant B cannot read, edit, activate, pause or simulate tenant A's agent", async () => {
    const id = await createAgent(ctx(tenantA), {});
    await saveAgent(ctx(tenantA), id, valid({ name: "A-secret" }));
    expect(await getAgent(tenantB, id)).toBeNull();
    expect((await listAgents(tenantB)).agents.some(a => a.id === id)).toBe(false);
    await expect(saveAgent(ctx(tenantB), id, valid({ name: "hijack" }))).rejects.toThrow(/could not find/);
    await expect(activateAgent(ctx(tenantB), id)).rejects.toThrow(/could not find/);
    await expect(pauseAgent(ctx(tenantB), id)).rejects.toThrow(/could not find/);
    await expect(addKnowledgeDoc(ctx(tenantB), id, "x", "y")).rejects.toThrow(/could not find/);
    await expect(simulateCall(ctx(tenantB), id)).rejects.toThrow(/could not find/);
    const a = await getAgent(tenantA, id);
    expect(a!.name).toBe("A-secret");
    expect(a!.status).toBe("draft");
  });
  it("rejects malformed agent ids without hitting the database", async () => {
    expect(await getAgent(tenantA, "not-a-uuid'; drop table agents;--")).toBeNull();
  });
});

describe("three agent slots", () => {
  it("refuses a fourth agent, even when asked at the same moment, until one is removed", async () => {
    const t = await mkTenant("Slots Co", 3);
    const res = await Promise.allSettled([1, 2, 3, 4, 5].map(() => createAgent(ctx(t), {})));
    expect(res.filter(r => r.status === "fulfilled")).toHaveLength(3);
    await expect(createAgent(ctx(t), {})).rejects.toThrow(/All 3 agent slots are in use/);
    const first = (await listAgents(t)).agents[0]!.id;
    await expect(removeAgent(ctx(t, "viewer"), first)).rejects.toThrow(/read-only/);
    await expect(removeAgent(ctx(tenantB), first)).rejects.toThrow(/could not find/);
    await removeAgent(ctx(t), first);
    const l = await listAgents(t);
    expect(l.slotsUsed).toBe(2);
    expect(l.agents.some(a => a.id === first)).toBe(false);
    await createAgent(ctx(t), {});
    expect((await listAgents(t)).slotsUsed).toBe(3);
  });
  it("does not remove an agent that is calling, and stops its unfinished campaigns when it is removed", async () => {
    const t = await mkTenant("Busy Co", 3);
    const id = await createAgent(ctx(t), {});
    await saveAgent(ctx(t), id, valid());
    const list = (await pool.query("insert into contact_lists(tenant_id,name) values ($1,'L') returning id", [t])).rows[0].id;
    const camp = (await pool.query("insert into campaigns(tenant_id,agent_id,agent_version,list_id,name,status) values ($1,$2,1,$3,'C','running') returning id", [t, id, list])).rows[0].id;
    await expect(removeAgent(ctx(t), id)).rejects.toThrow(/calling right now/);
    await pool.query("update campaigns set status='paused' where id=$1", [camp]);
    await removeAgent(ctx(t), id);
    expect((await pool.query("select status from campaigns where id=$1", [camp])).rows[0].status).toBe("stopped");
    expect((await listAgents(t)).slotsUsed).toBe(0);
  });
});
