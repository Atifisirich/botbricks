import { MockVoiceProvider, SarvamAgentsProvider, sarvamAgentsEnv, type VoiceProvider } from "@botbricks/channels";

/**
 * VOICE_PROVIDER = mock | sarvam. (Vobiz + own pipeline plugs in here later behind the same VoiceProvider interface.)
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
  throw new Error(`Unknown VOICE_PROVIDER "${kind}". Use mock or sarvam.`);
}
