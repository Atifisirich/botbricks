import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { loadAgentSnapshot } from "@botbricks/jobs";
import { pool } from "../../src/lib/db";
import { KNOWLEDGE_CHAR_LIMIT, assembleKnowledge } from "../../src/lib/agents/knowledge";
import { addKnowledgeDoc, activateAgent, createAgent, getAgent, removeKnowledgeDoc, saveAgent, type Ctx } from "../../src/lib/agents/store";
import { extractDocumentText, MAX_UPLOAD_BYTES } from "../../src/lib/agents/extract";
import type { AgentInput } from "../../src/lib/agents/schema";

let tenant: string;
const ctx = (): Ctx => ({ tenantId: tenant, userId: randomUUID(), role: "tenant_admin" });
const form = (over: Partial<AgentInput> = {}): AgentInput => ({
  name: "KB agent", job: "Answer fee questions", description: "", voiceId: "mock-asha", languages: ["en"], openingLine: "Hello, how can we help?",
  instructions: "Answer using the knowledge.", knowledgeText: "Fees are 10000 per term.", fields: [], outcomes: ["Interested"], voicemail: "hangup", maxDurationSec: 300, ...over });

/** Smallest valid single-page PDF with one line of text. */
function tinyPdf(text: string): Uint8Array {
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 100] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${`BT /F1 12 Tf 10 50 Td (${text}) Tj ET`.length} >>\nstream\nBT /F1 12 Tf 10 50 Td (${text}) Tj ET\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  let out = "%PDF-1.4\n"; const offs: number[] = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map(o => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(out);
}

beforeAll(async () => {
  tenant = (await pool.query("insert into tenants(name) values ('KB School') returning id")).rows[0].id;
  await pool.query("insert into entitlements(tenant_id,product_id,max_active_agents,max_users,max_concurrent) select $1,id,5,5,5 from products where slug='calling'", [tenant]);
});
afterAll(async () => { await pool.end(); });

describe("knowledge budget (Sarvam 12000-char variable)", () => {
  it("keeps everything when it fits", () => {
    const b = assembleKnowledge([{ title: "t", content: "a".repeat(100), source: "typed" }, { title: "f.pdf", content: "b".repeat(200), source: "upload" }]);
    expect(b.truncated).toBe(false); expect(b.usedChars).toBe(100 + 2 + 200); expect(b.parts.join("\n\n").length).toBe(b.usedChars);
  });
  it("prioritises pasted text, truncates the first doc that does not fit, drops the rest, never exceeds the limit", () => {
    const b = assembleKnowledge([
      { title: "big.pdf", content: "Sentence one. ".repeat(2000), source: "upload" },
      { title: "typed", content: "FACT ".repeat(100), source: "typed" },
      { title: "late.docx", content: "late", source: "upload" }]);
    expect(b.parts[0]).toMatch(/^FACT/);                       // typed first even though added later
    expect(b.parts.join("\n\n").length).toBeLessThanOrEqual(KNOWLEDGE_CHAR_LIMIT);
    expect(b.truncated).toBe(true);
    expect(b.items.map(i => i.status)).toEqual(["full", "partial", "dropped"]);
    expect(b.totalChars).toBeGreaterThan(KNOWLEDGE_CHAR_LIMIT);
  });
});

describe("document extraction limits", () => {
  it("reads a PDF", async () => {
    const t = await extractDocumentText(tinyPdf("Admission fee is 5000"), "fees.pdf");
    expect(t).toContain("Admission fee is 5000");
  });
  it("rejects wrong types, mismatched content, empty and oversized files", async () => {
    await expect(extractDocumentText(new Uint8Array(0), "a.pdf")).rejects.toThrow(/empty/);
    await expect(extractDocumentText(new Uint8Array(MAX_UPLOAD_BYTES + 1), "a.pdf")).rejects.toThrow(/too large/);
    await expect(extractDocumentText(new TextEncoder().encode("hello"), "a.exe")).rejects.toThrow(/Only PDF, DOCX and TXT/);
    await expect(extractDocumentText(new TextEncoder().encode("not a pdf"), "a.pdf")).rejects.toThrow(/not a valid PDF/);
    await expect(extractDocumentText(new TextEncoder().encode("not a zip"), "a.docx")).rejects.toThrow(/not a valid DOCX/);
    await expect(extractDocumentText(new Uint8Array([104, 105, 0, 1, 2]), "a.txt")).rejects.toThrow(/not a text file/);
    await expect(extractDocumentText(new TextEncoder().encode("PK\x03\x04junk"), "a.docx")).rejects.toThrow(/could not read/);
  });
  it("reads plain text", async () => { expect(await extractDocumentText(new TextEncoder().encode("Hello\r\n\r\n\r\nworld"), "n.txt")).toBe("Hello\n\nworld"); });
});

describe("knowledge is pinned per agent version", () => {
  it("snapshots at save/activate, and live doc changes on an active agent create a NEW version", async () => {
    const c = ctx();
    const id = await createAgent(c, {});
    await saveAgent(c, id, form());
    // draft: pinned in place on the current (only) version
    expect((await loadAgentSnapshot(pool, id, 1)).knowledge).toEqual(["Fees are 10000 per term."]);
    await addKnowledgeDoc(c, id, "timings.pdf", "School timings are 9 to 4.");
    expect((await loadAgentSnapshot(pool, id, 1)).knowledge).toEqual(["Fees are 10000 per term.", "School timings are 9 to 4."]);

    await activateAgent(c, id);
    // a campaign is running on version 1; the owner now uploads another document
    const added = await addKnowledgeDoc(c, id, "hostel.docx", "Hostel fee is 2000.");
    expect(added).toEqual({ version: 2, newVersion: true });
    expect((await loadAgentSnapshot(pool, id, 1)).knowledge).toEqual(["Fees are 10000 per term.", "School timings are 9 to 4."]); // unchanged
    expect((await loadAgentSnapshot(pool, id, 2)).knowledge.at(-1)).toBe("Hostel fee is 2000.");

    // editing the pasted text on the live agent also versions, and removal of a doc does too
    const s = await saveAgent(c, id, form({ knowledgeText: "Fees are 12000 per term." }));
    expect(s.version).toBe(3);
    expect((await loadAgentSnapshot(pool, id, 2)).knowledge[0]).toBe("Fees are 10000 per term.");
    expect((await loadAgentSnapshot(pool, id, 3)).knowledge[0]).toBe("Fees are 12000 per term.");
    const detail = await getAgent(tenant, id);
    await removeKnowledgeDoc(c, id, detail!.knowledgeDocs.find(d => d.title === "hostel.docx")!.id);
    expect((await loadAgentSnapshot(pool, id, 4)).knowledge.join("|")).not.toContain("Hostel");
    expect((await loadAgentSnapshot(pool, id, 3)).knowledge.join("|")).toContain("Hostel");
  });
  it("a pinned snapshot never exceeds 12000 chars and the UI model reports truncation", async () => {
    const c = ctx();
    const id = await createAgent(c, {});
    await saveAgent(c, id, form({ knowledgeText: "x".repeat(9000) }));
    await addKnowledgeDoc(c, id, "long.pdf", "Line of text.\n".repeat(1000));
    const snap = await loadAgentSnapshot(pool, id, 1);
    expect(snap.knowledge.join("\n\n").length).toBeLessThanOrEqual(KNOWLEDGE_CHAR_LIMIT);
    const d = await getAgent(tenant, id);
    expect(d!.knowledgeBudget.truncated).toBe(true);
    expect(d!.knowledgeBudget.items.find(i => i.title === "long.pdf")!.status).toBe("partial");
  });
  it("versions created before pinning fall back to the live documents", async () => {
    const id = (await pool.query(`insert into agents(tenant_id,product_id,name,status,current_version) values ($1,(select id from products where slug='calling'),'Legacy','active',1) returning id`, [tenant])).rows[0].id as string;
    await pool.query("insert into agent_versions(tenant_id,agent_id,version,config) values ($1,$2,1,'{\"instructions\":\"x\"}')", [tenant, id]);
    await pool.query("insert into knowledge_docs(tenant_id,agent_id,title,content,source) values ($1,$2,'k','legacy fact','typed')", [tenant, id]);
    expect((await loadAgentSnapshot(pool, id, 1)).knowledge).toEqual(["legacy fact"]);
  });
});
