import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import pg from "pg";
import { randomUUID as uuid } from "node:crypto";
import { signedHeaders, webhookToken } from "@botbricks/channels";

const pool = new pg.Pool({ host: "localhost", user: "postgres", password: process.env.PGPASSWORD ?? "postgres", database: "botbricks_runtime_test" });
vi.mock("@/lib/db", () => ({ pool, query: vi.fn() }));

const SECRET = "test-signing-secret";
process.env.WEBHOOK_SIGNING_SECRET = SECRET;
process.env.CRON_SECRET = "cron-secret";
process.env.VOICE_PROVIDER = "mock";
process.env.API_RATE_LIMIT_PER_MIN = "5";

import { generateApiKey } from "@/lib/integrations";

let productId: string;
interface T { t: string; agent: string; key: string; conv: string }
async function mkTenant(balance = 100000): Promise<T> {
  const t = uuid();
  await pool.query("insert into tenants(id,name) values ($1,'T')", [t]);
  await pool.query("insert into entitlements(tenant_id,product_id,max_active_agents,max_users,max_concurrent) values ($1,$2,3,5,5)", [t, productId]);
  await pool.query("insert into wallets(tenant_id,balance_paise) values ($1,$2)", [t, balance]);
  const agent = (await pool.query("insert into agents(tenant_id,product_id,name,status) values ($1,$2,'Fees','active') returning id", [t, productId])).rows[0].id;
  await pool.query("insert into agent_versions(tenant_id,agent_id,version,config) values ($1,$2,1,'{\"openingLine\":\"Hi\"}')", [t, agent]);
  const g = generateApiKey();
  await pool.query("insert into api_keys(tenant_id,name,key_hash,prefix) values ($1,'k',$2,$3)", [t, g.hash, g.prefix]);
  const conv = (await pool.query(`insert into conversations(tenant_id,product_id,channel,agent_id,agent_version,direction,provider,provider_ref,status,started_at)
    values ($1,$2,'voice',$3,1,'outbound','sarvam',$4,'in_progress',now()) returning id`, [t, productId, agent, "att-" + uuid()])).rows[0].id;
  return { t, agent, key: g.key, conv };
}
const get = (path: string, key?: string) => new Request("http://x" + path, { headers: key ? { authorization: `Bearer ${key}` } : {} });
const post = (path: string, body: unknown, key: string) => new Request("http://x" + path, { method: "POST", body: JSON.stringify(body), headers: { authorization: `Bearer ${key}` } });

beforeAll(async () => { productId = (await pool.query("select id from products where slug='calling'")).rows[0].id; });
afterAll(async () => { await pool.end(); });

describe("voice webhooks", () => {
  const body = (ref: string) => JSON.stringify({ attempt_id: ref, status: "connected", duration: 70, interaction_transcript: [{ role: "user", text: "ok" }] });
  it("sarvam: bad token 401; valid token processes once; replay is 200 duplicate", async () => {
    const { POST } = await import("@/app/api/webhooks/voice/sarvam/route");
    const a = await mkTenant();
    const url = (c: string, t: string) => `http://x/api/webhooks/voice/sarvam?c=${c}&t=${t}`;
    expect((await POST(new Request(url(a.conv, "nope"), { method: "POST", body: body("r") }))).status).toBe(401);
    const ok = () => POST(new Request(url(a.conv, webhookToken(SECRET, a.conv)), { method: "POST", body: body("att-1") }));
    const r1 = await ok(); expect(r1.status).toBe(200); expect((await r1.json()).status).toBe("processed");
    const r2 = await ok(); expect(r2.status).toBe(200); expect((await r2.json()).status).toBe("duplicate");
    expect((await pool.query("select count(*)::int n from usage_records where conversation_id=$1", [a.conv])).rows[0].n).toBe(1);
    // a token minted for another conversation cannot settle this one
    expect((await POST(new Request(url(a.conv, webhookToken(SECRET, uuid())), { method: "POST", body: body("x") }))).status).toBe(401);
  });
  it("sarvam: opt-out in the transcript lands on the tenant DNC list", async () => {
    const { POST } = await import("@/app/api/webhooks/voice/sarvam/route");
    const a = await mkTenant();
    const list = (await pool.query("insert into contact_lists(tenant_id,name) values ($1,'L') returning id", [a.t])).rows[0].id;
    const ct = (await pool.query("insert into contacts(tenant_id,list_id,name,phone) values ($1,$2,'X','+919500000001') returning id", [a.t, list])).rows[0].id;
    await pool.query("update conversations set contact_id=$2 where id=$1", [a.conv, ct]);
    const raw = JSON.stringify({ attempt_id: "att-2", status: "connected", duration: 30, do_not_contact: true });
    expect((await POST(new Request(`http://x/api/webhooks/voice/sarvam?c=${a.conv}&t=${webhookToken(SECRET, a.conv)}`, { method: "POST", body: raw }))).status).toBe(200);
    expect((await pool.query("select count(*)::int n from dnc_entries where tenant_id=$1 and phone='+919500000001'", [a.t])).rows[0].n).toBe(1);
  });
  it("engine: signed envelope required; recording then end; duplicates 200", async () => {
    const { POST } = await import("@/app/api/webhooks/voice/engine/route");
    const a = await mkTenant(); await pool.query("update conversations set provider='plivo_pipeline', provider_ref=$2 where id=$1", [a.conv, a.conv]);
    const send = (obj: unknown, sign = true) => { const raw = JSON.stringify(obj); return POST(new Request("http://x/api/webhooks/voice/engine", { method: "POST", body: raw, headers: sign ? signedHeaders(SECRET, raw) : {} })); };
    const result = { providerRef: a.conv, status: "completed", turns: [], extracted: { q: 1 }, usage: { unit: "minute", rawSeconds: 61, connected: true, providerCostPaise: 0 }, startedAt: new Date().toISOString(), endedAt: new Date().toISOString() };
    expect((await send({ type: "call.ended", conversationId: a.conv, result }, false)).status).toBe(401);
    expect((await send({ type: "call.recording", conversationId: a.conv, recordingUrl: "https://r.example/x.wav" })).status).toBe(200);
    expect((await (await send({ type: "call.ended", conversationId: a.conv, result })).json()).status).toBe("processed");
    expect((await (await send({ type: "call.ended", conversationId: a.conv, result })).json()).status).toBe("duplicate");
    expect((await pool.query("select recording_path from conversations where id=$1", [a.conv])).rows[0].recording_path).toBe("https://r.example/x.wav");
  });
  it("inbound: token required, unknown number acknowledged", async () => {
    const { POST } = await import("@/app/api/webhooks/voice/sarvam/inbound/route");
    const { inboundToken } = await import("@/lib/runtime");
    const raw = JSON.stringify({ attempt_id: "in-x", agent_phone_number: "+918000000001", user_phone_number: "+919000000009" });
    expect((await POST(new Request("http://x/i?s=bad", { method: "POST", body: raw }))).status).toBe(401);
    const r = await POST(new Request(`http://x/i?s=${inboundToken(SECRET)}`, { method: "POST", body: raw }));
    expect(r.status).toBe(200); expect((await r.json()).status).toBe("no_agent");
  });
});

describe("cron", () => {
  it("requires the CRON_SECRET bearer", async () => {
    const tick = await import("@/app/api/cron/tick/route"), daily = await import("@/app/api/cron/daily/route");
    expect((await tick.GET(get("/api/cron/tick"))).status).toBe(401);
    expect((await tick.GET(get("/api/cron/tick", "wrong"))).status).toBe(401);
    expect((await daily.GET(get("/api/cron/daily"))).status).toBe(401);
    const ok = await tick.GET(new Request("http://x/api/cron/tick", { headers: { authorization: "Bearer cron-secret" } }));
    expect(ok.status).toBe(200); expect((await ok.json()).ok).toBe(true);
    const d = await daily.POST(new Request("http://x/api/cron/daily", { method: "POST", headers: { authorization: "Bearer cron-secret" } }));
    expect(d.status).toBe(200);
  });
});

describe("REST API v1", () => {
  it("authenticates, scopes by tenant, and never leaks across tenants", async () => {
    const a = await mkTenant(), b = await mkTenant();
    const agents = await import("@/app/api/v1/agents/route"), convs = await import("@/app/api/v1/conversations/route"), one = await import("@/app/api/v1/conversations/[id]/route");
    expect((await agents.GET(get("/api/v1/agents"))).status).toBe(401);
    expect((await agents.GET(get("/api/v1/agents", "bb_live_nope"))).status).toBe(401);
    const ra = await (await agents.GET(get("/api/v1/agents", a.key))).json();
    expect(ra.data.map((x: any) => x.id)).toEqual([a.agent]);
    const cl = await (await convs.GET(get("/api/v1/conversations?status=in_progress", b.key))).json();
    expect(cl.data.map((x: any) => x.id)).toEqual([b.conv]);
    expect((await one.GET(get("/x", a.key), { params: Promise.resolve({ id: b.conv }) })).status).toBe(404);
    expect((await one.GET(get("/x", a.key), { params: Promise.resolve({ id: a.conv }) })).status).toBe(200);
    expect((await convs.GET(get("/api/v1/conversations?status=bogus", a.key))).status).toBe(400);
  });
  it("rate limits per key and sets headers", async () => {
    const a = await mkTenant(); const { GET } = await import("@/app/api/v1/agents/route");
    let last: Response | null = null;
    for (let i = 0; i < 6; i++) last = await GET(get("/api/v1/agents", a.key));
    expect(last!.status).toBe(429); expect(last!.headers.get("retry-after")).toBeTruthy();
    const other = await mkTenant(); expect((await GET(get("/api/v1/agents", other.key))).status).toBe(200);
  });
  it("contacts: create, upsert, DNC refused, tenant scoped", async () => {
    const a = await mkTenant(), b = await mkTenant(); const { GET, POST } = await import("@/app/api/v1/contacts/route");
    const c1 = await POST(post("/api/v1/contacts", { name: "Asha", phone: "98765 43210", custom: { fee: "500" } }, a.key));
    expect(c1.status).toBe(201); expect((await c1.json()).data.phone).toBe("+919876543210");
    expect((await POST(post("/api/v1/contacts", { name: "Asha R", phone: "+919876543210" }, a.key))).status).toBe(200);
    expect((await POST(post("/api/v1/contacts", { name: "x", phone: "1234567" }, a.key))).status).toBe(422);
    await pool.query("insert into dnc_entries(tenant_id,phone) values ($1,'+919876500000')", [a.t]);
    expect((await POST(post("/api/v1/contacts", { name: "x", phone: "9876500000" }, a.key))).status).toBe(409);
    expect((await (await GET(get("/api/v1/contacts", a.key))).json()).data).toHaveLength(1);
    expect((await (await GET(get("/api/v1/contacts", b.key))).json()).data).toHaveLength(0);
  });
  it("calls: places via the campaign path, refuses below the Rs 5 wallet floor and DNC numbers, rejects other tenants' agents", async () => {
    const a = await mkTenant(), poor = await mkTenant(499), b = await mkTenant(); const { POST } = await import("@/app/api/v1/calls/route");
    const r = await POST(post("/api/v1/calls", { agent_id: a.agent, phone: "9876543211", name: "Ravi" }, a.key));
    expect(r.status).toBe(202); const j = (await r.json()).data; expect(j.campaign_id).toBeTruthy();
    expect((await pool.query("select concurrency, max_attempts from campaigns where id=$1", [j.campaign_id])).rows[0]).toMatchObject({ concurrency: 1, max_attempts: 1 });
    const low = await POST(post("/api/v1/calls", { agent_id: poor.agent, phone: "9876543212" }, poor.key));
    expect(low.status).toBe(422); expect((await low.json()).error.message).toMatch(/₹5/);
    await pool.query("insert into dnc_entries(tenant_id,phone) values ($1,'+919876543213')", [a.t]);
    expect((await POST(post("/api/v1/calls", { agent_id: a.agent, phone: "9876543213" }, a.key))).status).toBe(422);
    expect((await POST(post("/api/v1/calls", { agent_id: b.agent, phone: "9876543214" }, a.key))).status).toBe(422);
    expect((await POST(post("/api/v1/calls", { agent_id: "nope", phone: "9876543214" }, a.key))).status).toBe(400);
  });
  it("results + openapi", async () => {
    const a = await mkTenant(); await pool.query(`insert into extracted_results(tenant_id,conversation_id,agent_id,"values") values ($1,$2,$3,'{"k":1}')`, [a.t, a.conv, a.agent]);
    const { GET } = await import("@/app/api/v1/results/route");
    expect((await (await GET(get("/api/v1/results", a.key))).json()).data[0].values).toEqual({ k: 1 });
    const oa = await import("@/app/api/v1/openapi.json/route");
    const doc = await oa.GET().json(); expect(doc.openapi).toMatch(/^3\./); expect(Object.keys(doc.paths)).toContain("/calls");
  });
});
