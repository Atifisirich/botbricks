/** "Hear it" in the agent builder: the voice and settings a call would use for one language, made by the voice server. */
import { allowedLanguageVoices, parseLibraryVoice, plivoEngineVoice, plivoPipelineConfig, previewVoice, sarvamEngineVoice, SARVAM_DEFAULT_VOICE_ID, voiceForLanguage, voiceLibrary, type LibraryVoiceInfo, type VoicePreview } from "@botbricks/channels";
import { agentEngine, femaleTeluguAllowed, premiumFor, voiceEngineFor } from "@botbricks/jobs";
import { pool } from "../db";
import { AppError, assertCanWrite, LANGUAGES } from "./schema";
import type { Ctx } from "./store";

// Trying voices in the library plays many samples, so the cap allows for a long session of choosing.
const DAILY_LIMIT = 500;

export interface PreviewInput {
  voiceId: string; languageVoices?: Record<string, string>; languages: string[]; language: string; text: string; tune?: VoicePreview["tune"]; phone: boolean;
  /** A Cartesia or Inworld library voice to try before choosing it. */
  speaker?: string;
  /** The Standard tab chosen in the builder (Standard 1 Plivo, Standard 2 Sarvam), saved or not. */
  voiceEngine?: string;
}

/** The whole voice library of a premium company this business has, for the agent builder's voice browser. */
export async function voiceLibraryFor(ctx: Ctx, company: string, env: Record<string, string | undefined> = process.env): Promise<LibraryVoiceInfo[]> {
  assertCanWrite(ctx.role);
  const cfg = plivoPipelineConfig(env);
  if (!cfg) throw new AppError("Voices are not available here.");
  if ((company !== "cartesia" && company !== "inworld") || !(await premiumFor(pool, ctx.tenantId)).includes(company)) throw new AppError("These voices are not available to this business.");
  try { return await voiceLibrary(cfg, company); } catch (e) {
    console.error(e);
    throw new AppError("We could not load the voices just now. Please try again.");
  }
}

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
  const engine = agentEngine(input.voiceEngine) ?? await voiceEngineFor(pool, ctx.tenantId);
  const speaks = engine === "sarvam" ? sarvamEngineVoice(chosen, languages) : plivoEngineVoice(chosen, languages);
  const premium = await premiumFor(pool, ctx.tenantId);
  // A voice being tried in the voice library, before it is chosen: only from a company this business has.
  const trying = input.speaker ? parseLibraryVoice(input.speaker) : undefined;
  if (input.speaker && (!trying || !premium.includes(trying.company))) throw new AppError("That voice is not available to this business.");
  const picked = allowedLanguageVoices(input.languageVoices, languages, engine, engine === "plivo" && (await femaleTeluguAllowed(pool, ctx.tenantId)), premium)[input.language];
  try {
    return await send(cfg, { text, language: input.language, speaker: trying ? input.speaker! : picked ?? voiceForLanguage(speaks, input.language, languages), tune: input.tune, phone: input.phone });
  } catch (e) {
    console.error(e);
    throw new AppError("We could not make that sample just now. Please try again.");
  }
}
