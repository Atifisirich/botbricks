import { HttpPlivoApi, MockVoiceProvider, PlivoPipelineProvider, plivoEnv, plivoPipelineConfig, SarvamAgentsProvider, sarvamAgentsEnv, type VoiceProvider } from "@botbricks/channels";

/**
 * VOICE_PROVIDER = mock | sarvam | pipeline (our own voice server with Plivo telephony).
 * pipeline needs PLIVO_AUTH_ID, PLIVO_AUTH_TOKEN, PLIVO_FROM_NUMBER, VOICE_SERVER_PUBLIC_URL, WEBHOOK_SIGNING_SECRET.
 * Sarvam needs SARVAM_API_KEY, SARVAM_ORG_ID, SARVAM_WORKSPACE_ID, SARVAM_APP_ID, SARVAM_CONNECTION_ID, SARVAM_AGENT_NUMBER, APP_BASE_URL, WEBHOOK_SIGNING_SECRET.
 */
export function voiceProviderFromEnv(e: Record<string, string | undefined> = process.env): VoiceProvider {
  const kind = (e.VOICE_PROVIDER || "mock").trim().toLowerCase();
  if (kind === "mock") return new MockVoiceProvider();
  if (kind === "sarvam") {
    const env = sarvamAgentsEnv(e);
    if (!env) throw new Error("VOICE_PROVIDER=sarvam but the SARVAM_* / APP_BASE_URL / WEBHOOK_SIGNING_SECRET settings are incomplete.");
    return new SarvamAgentsProvider(env);
  }
  if (kind === "pipeline") {
    const cfg = plivoPipelineConfig(e), plivo = plivoEnv(e);
    if (!cfg || !plivo) throw new Error("VOICE_PROVIDER=pipeline but the PLIVO_* / VOICE_SERVER_PUBLIC_URL / WEBHOOK_SIGNING_SECRET settings are incomplete.");
    return new PlivoPipelineProvider(cfg, new HttpPlivoApi(plivo));
  }
  throw new Error(`Unknown VOICE_PROVIDER "${kind}". Use mock, sarvam or pipeline.`);
}
