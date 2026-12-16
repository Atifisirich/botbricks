/** "Hear it" in the agent builder: the voice and settings a call would use for one language, made by the voice server. */
import { allowedLanguageVoices, plivoEngineVoice, plivoPipelineConfig, previewVoice, sarvamEngineVoice, SARVAM_DEFAULT_VOICE_ID, voiceForLanguage, type VoicePreview } from "@botbricks/channels";
import { femaleTeluguAllowed, premiumFor, voiceEngineFor } from "@botbricks/jobs";
import { pool } from "../db";
import { AppError, assertCanWrite, LANGUAGES } from "./schema";
import type { Ctx } from "./store";

const DAILY_LIMIT = 200;

export interface PreviewInput { voiceId: string; languageVoices?: Record<string, string>; languages: string[]; language: string; text: string; tune?: VoicePreview["tune"]; phone: boolean }

export async function voiceSample(ctx: Ctx, input: PreviewInput, send: typeof previewVoice = previewVoice, env: Record<string, string | undefined> = process.env): Promise<Uint8Array> {
  assertCanWrite(ctx.role);
  const cfg = plivoPipelineConfig(env);
  if ((env.VOICE_PROVIDER || "").trim().toLowerCase() !== "pipeline" || !cfg) throw new AppError("Voice samples are not available here.");
  const codes = LANGUAGES.map(l => l.code as string);
  const text = String(input.text ?? "").trim().slice(0, 300);
  if (!text || !codes.includes(input.language)) throw new AppError("Pick a language to hear.");
  // Each sample costs us money, so there is a daily cap per business.
  const used = (await pool.query<{ n: number }>("select count(*)::int n from audit_logs where tenant_id=$1 and action='agent.voice_preview' and created_at > now() - interval '1 day'", [ctx.tenantId])).rows[0]!.n;
  if (used >= DAILY_LIMIT) throw new AppError("You have played many samples today. Try again tomorrow.", "limit");
  await pool.query("insert into audit_logs(tenant_id,actor_id,action,target_type) values ($1,$2,'agent.voice_preview','agent')", [ctx.tenantId, ctx.userId]);

  const chosen = input.voiceId && input.voiceId !== SARVAM_DEFAULT_VOICE_ID ? input.voiceId : undefined;
  const languages = input.languages.filter(l => codes.includes(l));
  const engine = await voiceEngineFor(pool, ctx.tenantId);
  const speaks = engine === "sarvam" ? sarvamEngineVoice(chosen, languages) : plivoEngineVoice(chosen, languages);
  const picked = allowedLanguageVoices(input.languageVoices, languages, engine, engine === "plivo" && (await femaleTeluguAllowed(pool, ctx.tenantId)), await premiumFor(pool, ctx.tenantId))[input.language];
  try {
    return await send(cfg, { text, language: input.language, speaker: picked ?? voiceForLanguage(speaks, input.language, languages), tune: input.tune, phone: input.phone });
  } catch (e) {
    console.error(e);
    throw new AppError("We could not make that sample just now. Please try again.");
  }
}
