import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { loadAgentSnapshot } from "@botbricks/jobs";
import { pool } from "../../src/lib/db";
import { setVoiceEngine } from "../../src/lib/auth/admin";
import { createAgent, listVoices, saveAgent, voicePlans, type Ctx } from "../../src/lib/agents/store";

const RITIKA = "koyal:Hiqcy02wuf8a4sCMcdNO";
let tenant: string, agent: string, before: string | undefined;
const admin = { userId: randomUUID(), tenantId: null };
const ctx = (): Ctx => ({ tenantId: tenant, userId: randomUUID(), role: "tenant_admin" });
const form = (languages: string[]) => ({ name: "Voice agent", job: "x", description: "", voiceId: RITIKA, languages: languages as ["en"], openingLine: "Hello, how can we help?",
  instructions: "Help.", knowledgeText: "", fields: [], outcomes: ["Interested"], voicemail: "hangup" as const, maxDurationSec: 300 });
const spoken = async () => (await loadAgentSnapshot(pool, agent, 1)).voiceId;

beforeAll(async () => {
  before = process.env.VOICE_PROVIDER; process.env.VOICE_PROVIDER = "pipeline";
  tenant = (await pool.query("insert into tenants(name) values ('Voice School') returning id")).rows[0].id;
  agent = await createAgent(ctx(), {});
  await saveAgent(ctx(), agent, form(["en", "hi"]));
});
afterAll(async () => {
  await pool.query("delete from platform_settings where key='voice_engine'");
  if (before === undefined) delete process.env.VOICE_PROVIDER; else process.env.VOICE_PROVIDER = before;
  await pool.end();
});

describe("voice engine switch", () => {
  it("is Plivo unless changed; a business's choice beats the platform's", async () => {
    expect(await spoken()).toBe(RITIKA);
    await setVoiceEngine(pool, admin, null, "sarvam");
    expect(await spoken()).toBe("set:edcruiter"); // same gender, Sarvam's call voices
    await setVoiceEngine(pool, admin, tenant, "plivo");
    expect(await spoken()).toBe(RITIKA);
    await setVoiceEngine(pool, admin, tenant, "default");
    expect(await spoken()).toBe("set:edcruiter");
  });
  it("on Sarvam, female Telugu needs no separate permission and the screen shows who speaks", async () => {
    await setVoiceEngine(pool, admin, null, "plivo");
    await expect(saveAgent(ctx(), agent, form(["en", "te"]))).rejects.toThrow(/Female Telugu/);
    await setVoiceEngine(pool, admin, tenant, "sarvam");
    await saveAgent(ctx(), agent, form(["en", "te"]));
    expect(await spoken()).toBe("set:edcruiter");
    const plan = voicePlans(await listVoices(tenant), ["en", "te"], "sarvam")!;
    expect(plan.withTelugu[RITIKA]).toEqual({ en: "Aparna", te: "Kavitha" });
    expect(JSON.stringify(plan)).not.toMatch(/sarvam\)|plivo/i);
  });
  it("refuses unknown choices", async () => {
    await expect(setVoiceEngine(pool, admin, null, "default")).rejects.toThrow(/Plivo or Sarvam/);
    await expect(setVoiceEngine(pool, admin, tenant, "google")).rejects.toThrow(/Plivo or Sarvam/);
    await expect(setVoiceEngine(pool, admin, randomUUID(), "sarvam")).rejects.toThrow(/Unknown tenant/);
  });
});
