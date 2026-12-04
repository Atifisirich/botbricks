import type { AgentSnapshot, ChannelAdapter } from "../types";
export interface VoiceInfo { id: string; name: string; languages: string[]; sampleUrl?: string }
/** Voice channel adds agent lifecycle + batch + voices on top of the generic adapter. */
export interface VoiceProvider extends ChannelAdapter {
  readonly kind: "voice";
  upsertAgent(a: AgentSnapshot): Promise<{ providerAgentId: string }>;
  deleteAgent(providerAgentId: string): Promise<void>;
  listVoices(): Promise<VoiceInfo[]>;
  startBatch?(contacts: { to: string; vars: Record<string, string> }[], agent: AgentSnapshot): Promise<{ batchId: string }>;
  stopBatch?(batchId: string): Promise<void>;
  getRecordingUrl?(providerRef: string): Promise<string | null>;
}
