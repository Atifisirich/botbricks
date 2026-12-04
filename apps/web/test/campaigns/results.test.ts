import { afterAll, describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { exportMatrix, formatDuration, formatFieldValue, safeCell, sentimentLabel, toCsv, type FieldDef } from "../../src/lib/results/pivot";
import { exportResults, getCallDetail, getResults, listAssignees, playableRecording, updateFollowUp } from "../../src/lib/results/queries";
import { createCampaign, setCampaignStatus } from "../../src/lib/campaigns/service";
import { createApiKey, createWebhook, deleteWebhook, hashApiKey, listApiKeys, listWebhooks, revokeApiKey, rotateWebhookSecret, updateWebhook, validateWebhookUrl, verifyApiKey } from "../../src/lib/integrations";
import { mkCall, mkList, mkTenant, phone, pool, type Tenant } from "./helpers";

afterAll(async () => { await pool.end(); });

const FIELDS: FieldDef[] = [{ key: "promise_date", label: "Promise date", type: "date" }, { key: "already_paid", label: "Already paid", type: "yes_no" }];

describe("pivot helpers", () => {
  it("formats values, sentiment, durations", () => {
    expect(formatFieldValue("yes_no", "TRUE")).toBe("Yes"); expect(formatFieldValue("yes_no", false)).toBe("No"); expect(formatFieldValue("text", null)).toBe("");
    expect(formatFieldValue("choice", ["a", "b"])).toBe("a, b"); expect(formatFieldValue("number", 5)).toBe("5");
    expect(sentimentLabel(0.6)).toBe("Positive"); expect(sentimentLabel(-0.5)).toBe("Negative"); expect(sentimentLabel(0)).toBe("Neutral"); expect(sentimentLabel(null)).toBe("—");
    expect(formatDuration(61)).toBe("1m 01s"); expect(formatDuration(8)).toBe("8s"); expect(formatDuration(null)).toBe("—");
  });
  it("pivots: one column per field in order, then outcome etc.; missing values blank", () => {
    const m = exportMatrix([{ conversationId: "1", contactName: "Asha", contactPhone: "+919876543210", campaignName: "C", status: "completed", outcome: "Promised", attempts: 2, durationSec: 61,
      sentiment: 0.5, startedAt: "2026-12-07T05:30:00Z", actioned: false, assignedTo: null, assignedName: null, notes: null, values: { already_paid: "no" } }], FIELDS);
    expect(m.header).toEqual(["Contact", "Phone", "Campaign", "Promise date", "Already paid", "Outcome", "Call status", "Attempts", "Duration", "Sentiment", "Called at", "Actioned", "Assigned to", "Notes"]);
    expect(m.body[0]).toEqual(["Asha", "+919876543210", "C", "", "No", "Promised", "completed", "2", "61", "0.5", "2026-12-07T05:30:00.000Z", "No", "", ""]);
  });
  it("neutralises spreadsheet formula injection but leaves phones alone; CSV quoting", () => {
    expect(safeCell("=HYPERLINK(\"x\")")).toBe("'=HYPERLINK(\"x\")"); expect(safeCell("@cmd")).toBe("'@cmd"); expect(safeCell("-2+3")).toBe("'-2+3");
    expect(safeCell("+919876543210")).toBe("+919876543210"); expect(safeCell("-5")).toBe("-5"); expect(safeCell("hello")).toBe("hello");
    expect(toCsv({ header: ["a", "b"], body: [["x,y", 'he said "hi"\nok']] })).toBe('﻿a,b\r\n"x,y","he said ""hi""\nok"\r\n');
  });
});

async function campaignWithCalls(s: Tenant) {
  const list = await mkList(s.t, [{ name: "Asha", phone: phone(100) }, { name: "Bala", phone: phone(101) }, { name: "Chitra", phone: phone(102) }]);
  const c = await createCampaign(pool, s.admin, { name: "Fees", agentId: s.agent, listId: list, windowStart: 9, windowEnd: 21, days: [1], maxAttempts: 3, retryGapMinutes: 60, retryOutcomes: ["no_answer"], concurrency: 1 });
  await setCampaignStatus(pool, s.admin, c.id, "start");
  const ccs = (await pool.query("select cc.id, cc.contact_id, ct.name from campaign_contacts cc join contacts ct on ct.id=cc.contact_id where cc.campaign_id=$1 order by ct.name", [c.id])).rows;
  // Asha: first no answer, then a completed call (latest wins, attempts=2)
  await mkCall(s, { campaign: c.id, cc: ccs[0].id, contact: ccs[0].contact_id, status: "no_answer", outcome: null, values: null, at: "2026-12-07T05:00:00Z", duration: 0, sentiment: 0 });
  const ashaDone = await mkCall(s, { campaign: c.id, cc: ccs[0].id, contact: ccs[0].contact_id, at: "2026-12-07T07:00:00Z", values: { promise_date: "2026-12-11", already_paid: "no", stray_key: "ignored" } });
  const bala = await mkCall(s, { campaign: c.id, cc: ccs[1].id, contact: ccs[1].contact_id, outcome: "Call back later", at: "2026-12-07T06:00:00Z", values: { already_paid: "yes" }, sentiment: -0.6 });
  return { c: c.id, list, ashaDone, bala, ccs };
}

describe("results table", () => {
  it("one row per contact with latest call, attempts, and one value per field", async () => {
    const s = await mkTenant(); const { c, ashaDone } = await campaignWithCalls(s);
    const r = await getResults(pool, s.t, { campaignId: c });
    expect(r.fields.map(f => f.key)).toEqual(["promise_date", "already_paid"]);
    expect(r.total).toBe(2); expect(r.rows).toHaveLength(2);
    const asha = r.rows.find(x => x.contactName === "Asha")!;
    expect(asha).toMatchObject({ conversationId: ashaDone, attempts: 2, outcome: "Promised to pay", status: "completed", durationSec: 61, campaignName: "Fees" });
    expect(asha.values).toMatchObject({ promise_date: "2026-12-11", already_paid: "no" });
    expect(r.outcomes).toEqual(["Call back later", "Promised to pay"]);
    // agent scope = same contacts, grouped across campaigns
    const byAgent = await getResults(pool, s.t, { agentId: s.agent });
    expect(byAgent.total).toBe(2);
  });
  it("filters, searches, and paginates", async () => {
    const s = await mkTenant(); const { c, bala } = await campaignWithCalls(s);
    const q = (f: object) => getResults(pool, s.t, { campaignId: c }, f);
    expect((await q({ outcome: "Call back later" })).rows.map(r => r.contactName)).toEqual(["Bala"]);
    expect((await q({ q: "asha" })).total).toBe(1);
    expect((await q({ q: phone(101).slice(-5) })).rows[0]!.contactName).toBe("Bala");
    expect((await q({ q: "friday" })).total).toBe(2);                                     // summary search
    expect((await q({ from: "2026-12-07", to: "2026-12-07" })).total).toBe(2);
    expect((await q({ from: "2026-12-08" })).total).toBe(0);
    expect((await q({ status: "no_answer" })).total).toBe(0);                             // latest call is what is filtered
    expect((await q({ pageSize: 1, page: 2 })).rows).toHaveLength(1);
    expect((await q({ pageSize: 1 })).total).toBe(2);
    expect((await q({ actioned: "open" })).total).toBe(2); expect((await q({ actioned: "done" })).total).toBe(0);
    expect((await q({ assignedTo: "not-a-uuid" })).total).toBe(0);
    await updateFollowUp(pool, s.manager, bala, { actioned: true, assignedTo: s.adminId, notes: "Called back" });
    expect((await q({ actioned: "done" })).rows[0]).toMatchObject({ contactName: "Bala", assignedName: "admin user", notes: "Called back" });
    expect((await q({ assignedTo: s.adminId })).total).toBe(1);
  });
  it("is tenant-scoped", async () => {
    const a = await mkTenant(), b = await mkTenant(); const { c, ashaDone } = await campaignWithCalls(a);
    await expect(getResults(pool, b.t, { campaignId: c })).rejects.toThrow(/could not find/);
    await expect(getResults(pool, b.t, { agentId: a.agent })).rejects.toThrow(/could not find/);
    expect(await getCallDetail(pool, b.t, ashaDone)).toBeNull();
    await expect(updateFollowUp(pool, b.admin, ashaDone, { actioned: true })).rejects.toThrow(/not found|no results/);
    await expect(exportResults(pool, b.admin, { campaignId: c }, {}, "csv")).rejects.toThrow(/could not find/);
    expect((await pool.query("select actioned from extracted_results where conversation_id=$1", [ashaDone])).rows[0].actioned).toBe(false);
  });
});

describe("call detail and follow-ups", () => {
  it("returns transcript, fields, cost, summary, timestamps", async () => {
    const s = await mkTenant(); const { ashaDone } = await campaignWithCalls(s);
    await pool.query("insert into usage_records(tenant_id,product_id,conversation_id,unit,raw_seconds,billed_units,amount_paise) values ($1,$2,$3,'minute',61,2,1400)", [s.t, s.productId, ashaDone]);
    await pool.query("update conversations set recording_path='https://cdn.example.com/r.mp3' where id=$1", [ashaDone]);
    const d = (await getCallDetail(pool, s.t, ashaDone))!;
    expect(d).toMatchObject({ agentName: "Fees", contactName: "Asha", campaignName: "Fees", outcome: "Promised to pay", summary: "Parent will pay on Friday", durationSec: 61, cost: { billedMinutes: 2, amountPaise: 1400 } });
    expect(d.turns).toHaveLength(2); expect(d.fields).toHaveLength(2); expect(d.values.promise_date).toBe("2026-12-11");
    expect(playableRecording(d.recordingPath)).toBe("https://cdn.example.com/r.mp3"); expect(playableRecording("calls/abc.mp3")).toBeNull();
    expect(await getCallDetail(pool, s.t, "not-a-uuid")).toBeNull();
  });
  it("assigns only to team members, needs write role, stores notes", async () => {
    const s = await mkTenant(), o = await mkTenant(); const { ashaDone } = await campaignWithCalls(s);
    expect((await listAssignees(pool, s.t)).map(a => a.name).sort()).toEqual(["admin user", "manager user", "viewer user"]);
    await expect(updateFollowUp(pool, s.viewer, ashaDone, { actioned: true })).rejects.toThrow(/read-only/);
    await expect(updateFollowUp(pool, s.admin, ashaDone, { assignedTo: o.adminId })).rejects.toThrow(/your team/);
    await updateFollowUp(pool, s.manager, ashaDone, { assignedTo: s.manager.userId, notes: "  Call after 5pm  ", actioned: true });
    expect((await pool.query(`select actioned, assigned_to, notes from extracted_results where conversation_id=$1`, [ashaDone])).rows[0]).toEqual({ actioned: true, assigned_to: s.manager.userId, notes: "Call after 5pm" });
    await updateFollowUp(pool, s.manager, ashaDone, { assignedTo: null, actioned: false });
    expect((await pool.query(`select actioned, assigned_to from extracted_results where conversation_id=$1`, [ashaDone])).rows[0]).toEqual({ actioned: false, assigned_to: null });
  });
});

describe("export", () => {
  it("exports CSV and XLSX with a column per field, honours filters, writes an audit row", async () => {
    const s = await mkTenant(); const { c } = await campaignWithCalls(s);
    const csv = await exportResults(pool, s.viewer, { campaignId: c }, {}, "csv");          // viewers may export when enabled
    expect(csv.contentType).toMatch(/text\/csv/); expect(csv.filename).toMatch(/^fees-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(csv.body.toString("utf8").charCodeAt(0)).toBe(0xfeff); // BOM so Excel reads UTF-8
    const lines = csv.body.toString("utf8").replace(/^﻿/, "").trim().split("\r\n");
    expect(lines[0]).toBe("Contact,Phone,Campaign,Promise date,Already paid,Outcome,Call status,Attempts,Duration,Sentiment,Called at,Actioned,Assigned to,Notes");
    expect(lines).toHaveLength(3); expect(lines.join("\n")).toContain("Asha,+919000000100,Fees,2026-12-11,No,Promised to pay,completed,2,61");
    expect(lines.join("\n")).not.toContain("stray_key");
    const filtered = await exportResults(pool, s.admin, { campaignId: c }, { outcome: "Call back later" }, "csv");
    expect(filtered.body.toString("utf8").trim().split("\r\n")).toHaveLength(2);
    const x = await exportResults(pool, s.admin, { agentId: s.agent }, {}, "xlsx");
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(x.body as unknown as ArrayBuffer);
    expect(wb.worksheets[0]!.rowCount).toBe(3); expect(wb.worksheets[0]!.getRow(1).getCell(4).value).toBe("Promise date");
    expect((await pool.query("select count(*)::int n from audit_logs where tenant_id=$1 and action='results.export'", [s.t])).rows[0].n).toBe(3);
  });
  it("is refused when exports are disabled for the tenant", async () => {
    const s = await mkTenant({ exports: false }); const { c } = await campaignWithCalls(s);
    await expect(exportResults(pool, s.admin, { campaignId: c }, {}, "csv")).rejects.toThrow(/Exports are turned off/);
    expect((await getResults(pool, s.t, { campaignId: c })).total).toBe(2);               // viewing is unaffected
  });
});

describe("API keys and webhooks", () => {
  it("stores only a sha256 hash + prefix, shows the key once, verifies and revokes", async () => {
    const s = await mkTenant();
    const k = await createApiKey(pool, s.admin, "AutoEd sync");
    expect(k.key).toMatch(/^bb_live_[A-Za-z0-9_-]{43}$/); expect(k.prefix).toBe(k.key.slice(0, 12));
    const row = (await pool.query("select * from api_keys where id=$1", [k.id])).rows[0];
    expect(row.key_hash).toBe(hashApiKey(k.key)); expect(row.key_hash).toMatch(/^[0-9a-f]{64}$/); expect(row.key_hash).not.toContain(k.key);
    expect(JSON.stringify(row)).not.toContain(k.key);
    expect(JSON.stringify(await listApiKeys(pool, s.t))).not.toContain(k.key);
    expect(JSON.stringify(await listApiKeys(pool, s.t))).not.toContain("key_hash");
    expect(await verifyApiKey(pool, k.key)).toEqual({ tenantId: s.t, keyId: k.id, branchIds: [] });
    expect(await verifyApiKey(pool, k.key + "x")).toBeNull(); expect(await verifyApiKey(pool, "nope")).toBeNull();
    expect((await createApiKey(pool, s.admin, "second")).key).not.toBe(k.key);
    await expect(revokeApiKey(pool, (await mkTenant()).admin, k.id)).rejects.toThrow(/not found/);   // other tenant cannot revoke
    await revokeApiKey(pool, s.admin, k.id);
    expect(await verifyApiKey(pool, k.key)).toBeNull();
    await expect(revokeApiKey(pool, s.admin, k.id)).rejects.toThrow(/already revoked/);
  });
  it("is tenant_admin only", async () => {
    const s = await mkTenant();
    await expect(createApiKey(pool, s.manager, "x")).rejects.toThrow(/tenant admin/);
    await expect(createApiKey(pool, s.viewer, "x")).rejects.toThrow(/tenant admin/);
    await expect(createApiKey(pool, s.admin, "  ")).rejects.toThrow(/name/);
    await expect(createWebhook(pool, s.manager, "https://example.com/h", ["conversation.completed"])).rejects.toThrow(/tenant admin/);
  });
  it("webhook CRUD: secret generated server-side, shown once, SSRF guard, tenant isolation", async () => {
    expect(validateWebhookUrl("https://hooks.example.com/botbricks")).toBeNull();
    for (const bad of ["http://example.com", "https://localhost/x", "https://127.0.0.1/x", "https://10.0.0.5/x", "https://192.168.1.1/x", "https://169.254.169.254/x", "https://[::1]/x", "https://intranet/x", "https://u:p@example.com/", "not a url", "https://a.internal/x"])
      expect(validateWebhookUrl(bad), bad).not.toBeNull();
    const s = await mkTenant(), o = await mkTenant();
    await expect(createWebhook(pool, s.admin, "http://example.com/h", ["conversation.completed"])).rejects.toThrow(/https/);
    await expect(createWebhook(pool, s.admin, "https://example.com/h", ["bogus"])).rejects.toThrow(/at least one event/);
    const w = await createWebhook(pool, s.admin, "https://example.com/h", ["conversation.completed", "conversation.completed"]);
    expect(w.secret).toMatch(/^whsec_[0-9a-f]{48}$/);
    const listed = await listWebhooks(pool, s.t);
    expect(listed).toHaveLength(1); expect(JSON.stringify(listed)).not.toContain(w.secret); expect(listed[0]).toMatchObject({ events: ["conversation.completed"], enabled: true });
    await updateWebhook(pool, s.admin, w.id, { enabled: false, events: ["campaign.completed"], url: "https://example.com/new" });
    expect((await listWebhooks(pool, s.t))[0]).toMatchObject({ enabled: false, url: "https://example.com/new", events: ["campaign.completed"] });
    expect(await rotateWebhookSecret(pool, s.admin, w.id)).not.toBe(w.secret);
    await expect(updateWebhook(pool, o.admin, w.id, { enabled: true })).rejects.toThrow(/not found/);
    await expect(rotateWebhookSecret(pool, o.admin, w.id)).rejects.toThrow(/not found/);
    await expect(deleteWebhook(pool, o.admin, w.id)).rejects.toThrow(/not found/);
    expect(await listWebhooks(pool, o.t)).toEqual([]);
    await deleteWebhook(pool, s.admin, w.id);
    expect(await listWebhooks(pool, s.t)).toEqual([]);
  });
});
