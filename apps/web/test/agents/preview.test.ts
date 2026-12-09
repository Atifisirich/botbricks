import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import type { VoicePreview } from "@botbricks/channels";
import { pool } from "../../src/lib/db";
import { setVoiceEngine } from "../../src/lib/auth/admin";
import { voiceSample } from "../../src/lib/agents/preview";
import type { Ctx } from "../../src/lib/agents/store";

const env = { VOICE_PROVIDER: "pipeline", VOICE_SERVER_PUBLIC_URL: "https://voice.example.com", WEBHOOK_SIGNING_SECRET: "s", PLIVO_FROM_NUMBER: "+918000000000" };
const RITIKA = "koyal:Hiqcy02wuf8a4sCMcdNO";
let tenant: string;
const ctx = (role: Ctx["role"] = "tenant_admin"): Ctx => ({ tenantId: tenant, userId: randomUUID(), role });
const sent: VoicePreview[] = [];
const send = async (_c: unknown, p: VoicePreview) => { sent.push(p); return new Uint8Array([1]); };
const hear = (voiceId: string, c = ctx()) => voiceSample(c, { voiceId, languages: ["en", "hi"], language: "hi", text: "Hello", tune: { pace: 1.1 }, phone: true }, send, env);

beforeAll(async () => { tenant = (await pool.query("insert into tenants(name) values ('Preview School') returning id")).rows[0].id; });
afterAll(async () => { await pool.query("delete from platform_settings where key='voice_engine:' || $1", [tenant]); await pool.end(); });

describe("hear a voice", () => {
  it("asks for the voice a call would use", async () => {
    const admin = { userId: randomUUID(), tenantId: null };
    await setVoiceEngine(pool, admin, tenant, "sarvam");
    await hear("set:ishita");
    expect(sent.at(-1)).toMatchObject({ speaker: "ishita_hi_edtech", language: "hi", tune: { pace: 1.1 }, phone: true });
    await hear("multi:priya"); // an older Sarvam voice is replaced too
    expect(sent.at(-1)!.speaker).toBe("sanchita_hi_interview");
    await hear(RITIKA); // replaced on Sarvam calls, so replaced here too
    expect(sent.at(-1)!.speaker).toBe("sanchita_hi_interview"); // Edcruiter's Hindi call voice
    await setVoiceEngine(pool, admin, tenant, "plivo");
    await hear("set:male");
    expect(sent.at(-1)!.speaker).toBe("koyal:OmziUEKO4d83QuGMo3bP"); // switched to Plivo: its male Hindi voice, not Sarvam
  });
  it("plays the voice picked for that language, and ignores one the calls cannot use", async () => {
    const admin = { userId: randomUUID(), tenantId: null };
    await setVoiceEngine(pool, admin, tenant, "sarvam");
    const pick = (languageVoices: Record<string, string>, language: string) => voiceSample(ctx(), { voiceId: "set:edcruiter", languageVoices, languages: ["en", "hi"], language, text: "Hello", phone: false }, send, env);
    await pick({ hi: "ishita_hi_edtech" }, "hi");
    expect(sent.at(-1)!.speaker).toBe("ishita_hi_edtech");
    await pick({ hi: "ishita_hi_edtech" }, "en");
    expect(sent.at(-1)!.speaker).toBe("aparna_en_edtech");
    await pick({ hi: RITIKA }, "hi"); // the agent may choose Plivo's voices on a Sarvam business
    expect(sent.at(-1)!.speaker).toBe(RITIKA);
    await pick({ hi: "nobody_hi_made_up" }, "hi"); // a voice that does not exist is ignored
    expect(sent.at(-1)!.speaker).toBe("sanchita_hi_interview");
  });
  it("refuses viewers and stops at the daily limit", async () => {
    await expect(hear(RITIKA, ctx("viewer"))).rejects.toThrow(/read-only/);
    await pool.query("insert into audit_logs(tenant_id,action) select $1,'agent.voice_preview' from generate_series(1,200)", [tenant]);
    await expect(hear(RITIKA)).rejects.toThrow(/many samples/);
  });
});
