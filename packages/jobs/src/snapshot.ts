import type { Pool, PoolClient } from "pg";
import { allowedLanguageVoices, backupVoiceFor, femaleTeluguKey, krispKey, llmKey, noiseCancelKey, needsFemaleTelugu, parsePremiums, plivoEngineVoice, PREMIUM_ALL, PREMIUM_DEFAULT_KEY, premiumKey, premiumOf, SARVAM_DEFAULT_VOICE_ID, sarvamEngineVoice, VOICE_ENGINE_DEFAULT_KEY, voiceEngineKey, type AgentSnapshot, type FieldSpec, type PremiumCompany, type VoiceEngine } from "@botbricks/channels";
type Q = Pool | PoolClient;

/** The premium voice companies this business may use: its own setting, else the platform's, else all three. */
export async function premiumFor(db: Q, tenantId: string): Promise<PremiumCompany[]> {
  const rows = (await db.query("select key, value from platform_settings where key = any($1)", [[premiumKey(tenantId), PREMIUM_DEFAULT_KEY]])).rows;
  const own = parsePremiums(rows.find(r => r.key === premiumKey(tenantId))?.value), all = parsePremiums(rows.find(r => r.key === PREMIUM_DEFAULT_KEY)?.value);
  return own ?? all ?? PREMIUM_ALL;
}

/** Has the platform admin switched female Telugu voices on for this client? */
export async function femaleTeluguAllowed(db: Q, tenantId: string): Promise<boolean> {
  return (await db.query("select value from platform_settings where key=$1", [femaleTeluguKey(tenantId)])).rows[0]?.value === true;
}

/** The super admin's Plivo noise cancellation strength for this business, or undefined when it is off. */
export async function noiseCancellationFor(db: Q, tenantId: string): Promise<number | undefined> {
  const v = (await db.query("select value from platform_settings where key=$1", [noiseCancelKey(tenantId)])).rows[0]?.value;
  return typeof v === "number" && v >= 60 && v <= 100 ? v : undefined;
}

/** The AI the super admin chose for this business's replies, or undefined for the default. */
export async function llmFor(db: Q, tenantId: string): Promise<string | undefined> {
  const v = (await db.query("select value from platform_settings where key=$1", [llmKey(tenantId)])).rows[0]?.value;
  return typeof v === "string" && v ? v : undefined;
}

/** Whether the super admin switched Krisp voice isolation on for this business. */
export async function krispFor(db: Q, tenantId: string): Promise<boolean> {
  return (await db.query("select value from platform_settings where key=$1", [krispKey(tenantId)])).rows[0]?.value === true;
}

/** The business's own setting, else the platform's, else Plivo. */
export async function voiceEngineFor(db: Q, tenantId: string): Promise<VoiceEngine> {
  const rows = (await db.query("select key, value from platform_settings where key = any($1)", [[voiceEngineKey(tenantId), VOICE_ENGINE_DEFAULT_KEY]])).rows;
  const of = (key: string) => rows.find(r => r.key === key)?.value as unknown;
  return (of(voiceEngineKey(tenantId)) ?? of(VOICE_ENGINE_DEFAULT_KEY)) === "sarvam" ? "sarvam" : "plivo";
}

/** The Standard voice company an agent chose itself (Standard 1 Plivo, Standard 2 Sarvam), or undefined to follow the business. */
export const agentEngine = (v: unknown): VoiceEngine | undefined => (v === "plivo" || v === "sarvam" ? v : undefined);

/** Build the immutable agent snapshot a campaign runs with (agent_versions.config + collect_fields + knowledge). */
export async function loadAgentSnapshot(db: Q, agentId: string, version: number): Promise<AgentSnapshot> {
  const a = (await db.query("select a.id, a.name, a.tenant_id, v.config from agents a join agent_versions v on v.agent_id=a.id and v.version=$2 where a.id=$1", [agentId, version])).rows[0];
  if (!a) throw new Error(`agent ${agentId} v${version} not found`);
  const c = a.config as Record<string, any>;
  // Fields are pinned inside the version's config so a running campaign keeps the fields it started with; older versions fall back to the live table.
  const fields = (Array.isArray(c.fields) && c.fields.length ? c.fields
    : (await db.query("select key,label,type,options,required from collect_fields where agent_id=$1 order by sort_order", [agentId])).rows) as FieldSpec[];
  // Knowledge is pinned inside the version's config at save/upload time (prioritised, <= 12000 chars). Only versions that pre-date pinning read live docs.
  const kb: string[] = Array.isArray(c.knowledge) ? c.knowledge as string[]
    : (await db.query("select content from knowledge_docs where agent_id=$1 or (agent_id is null and tenant_id=(select tenant_id from agents where id=$1)) order by created_at, id", [agentId])).rows.map(r => r.content as string);
  // Result rules are read from the agent's latest version, so a corrected rule applies from the next call.
  const latest = (await db.query("select v.config->'resultRules' as rules from agents a join agent_versions v on v.agent_id=a.id and v.version=a.current_version where a.id=$1", [agentId])).rows[0]?.rules;
  // The voice engine is read at dial time, not pinned in the version, so a super admin's switch applies from the next call.
  // On Sarvam the female Telugu permission does not apply: the admin chose Sarvam for everything.
  // An agent that chose Standard 1 (Plivo) or Standard 2 (Sarvam) uses that; otherwise the business's engine.
  const sarvam = (process.env.VOICE_PROVIDER || "").trim().toLowerCase() === "pipeline" && (agentEngine(c.voiceEngine) ?? await voiceEngineFor(db, a.tenant_id)) === "sarvam";
  // Switched off after the agent was saved: calls go back to the automatic voice.
  const femaleTelugu = !sarvam && (await femaleTeluguAllowed(db, a.tenant_id));
  const pipeline = (process.env.VOICE_PROVIDER || "").trim().toLowerCase() === "pipeline";
  // A premium voice from a company the super admin has not given this business (or has taken away) gives way to a
  // standard voice of the same gender.
  const premium = await premiumFor(db, a.tenant_id);
  const company = premiumOf(c.voiceId);
  const chosen: string | undefined = company && !premium.includes(company) ? backupVoiceFor(c.voiceId!) : c.voiceId;
  const voiceId = sarvam ? sarvamEngineVoice(chosen, c.languages ?? [])
    // Cartesia and Inworld have their own female Telugu voices, so that permission (about Plivo's missing one) does not apply.
    : premiumOf(chosen) === "cartesia" || premiumOf(chosen) === "inworld" ? chosen
    : needsFemaleTelugu(chosen, c.languages ?? []) && !femaleTelugu ? SARVAM_DEFAULT_VOICE_ID
    : pipeline ? plivoEngineVoice(chosen, c.languages ?? []) : chosen;
  // A voice picked for one language that these calls cannot use is dropped; that language follows voiceId.
  const languageVoices = allowedLanguageVoices(c.languageVoices, c.languages ?? [], sarvam ? "sarvam" : "plivo", femaleTelugu, premium);
  return { agentId, version, name: a.name, openingLine: c.openingLine ?? "", instructions: c.instructions ?? "", overview: c.overview, style: c.style, rules: c.rules, voiceTuning: c.voiceTuning, languageVoices, languages: c.languages ?? ["en"], voiceId,
    fields, outcomes: c.outcomes ?? [], resultRules: latest ?? undefined,
    // Unlike the rules above, the answer-based results are pinned to the version being run, so a draft version never changes a live call.
    resultLogic: c.resultLogic ?? undefined, maxDurationSec: c.maxDurationSec ?? 300, transferNumber: c.transferNumber, knowledge: kb, voicemail: c.voicemail ?? "hangup",
    noiseCancellation: await noiseCancellationFor(db, a.tenant_id), krisp: await krispFor(db, a.tenant_id), llm: await llmFor(db, a.tenant_id) };
}
