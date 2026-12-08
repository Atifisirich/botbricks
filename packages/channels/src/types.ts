/** Channel-agnostic contracts. Voice, WhatsApp, GBP, web chat all implement ChannelAdapter. */
export type ChannelKind = "voice" | "whatsapp" | "gbp" | "web_chat" | "instagram" | "email" | "sms";
export interface Turn { role: "agent" | "user" | "system"; text: string; at: string }
export interface UsageReport { unit: "minute" | "conversation" | "message"; rawSeconds: number; connected: boolean; providerCostPaise: number; costParts?: CostParts }
/** What a call cost the platform, in paise, by item. stt, sarvamVoice and ai are paid to Sarvam; plivoVoice and phone to Plivo. */
export interface CostParts { stt: number; sarvamVoice: number; plivoVoice: number; ai: number; phone: number; voices: "sarvam" | "plivo" }
export interface ConversationResult {
  providerRef: string; status: "completed" | "failed" | "no_answer" | "busy" | "voicemail";
  turns: Turn[]; extracted: Record<string, unknown>; outcome?: string; sentiment?: number; summary?: string;
  /** The caller's own words that prove the outcome. */
  said?: string;
  recordingUrl?: string; usage: UsageReport; startedAt: string; endedAt: string;
}
export interface InboundEvent { providerEventId: string; providerRef: string; type: string; payload: unknown }
export interface ChannelAdapter {
  readonly kind: ChannelKind; readonly provider: string;
  /** Start a conversation (outbound call / message). Returns provider reference. */
  start(req: StartRequest): Promise<{ providerRef: string }>;
  /** Parse+verify a provider webhook into normalized events (throws on bad signature). */
  handleWebhook(headers: Record<string, string>, rawBody: string): Promise<InboundEvent[]>;
  /** Fetch final transcript/messages + usage. Must be idempotent. */
  fetchResult(providerRef: string): Promise<ConversationResult>;
}
export interface FieldSpec { key: string; label: string; type: "yes_no" | "choice" | "date" | "number" | "rating" | "text"; options?: string[]; required?: boolean }
/** When a call result may be chosen. `group` says whether the business still has something to do. */
export interface ResultRule { group: "act" | "closed"; when: string; notWhen?: string; proof: boolean }
export interface AgentSnapshot {
  agentId: string; version: number; name: string; openingLine: string; instructions: string; languages: string[];
  /** Optional builder sections: what the call is about, how to sound, and what to always or never do. */
  overview?: string; style?: string; rules?: string;
  /** A voice chosen for one language, e.g. { hi: "sanchita_hi_interview" }. Others follow voiceId. */
  languageVoices?: Record<string, string>;
  voiceTuning?: { pace?: number; volume?: number; pitch?: number; expressiveness?: number };
  voiceId?: string; fields: FieldSpec[]; outcomes: string[]; maxDurationSec: number; transferNumber?: string;
  /** Rules the business wrote per outcome; missing ones come from defaultRule(). */
  resultRules?: Record<string, ResultRule>;
  knowledge: string[]; voicemail: "hangup" | "hangup_and_retry" | "leave_message";
}
export interface StartRequest { tenantId: string; conversationId: string; to: string; fromNumber?: string; agent: AgentSnapshot; vars: Record<string, string> }
