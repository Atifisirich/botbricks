/** Channel-agnostic contracts. Voice, WhatsApp, GBP, web chat all implement ChannelAdapter. */
export type ChannelKind = "voice" | "whatsapp" | "gbp" | "web_chat" | "instagram" | "email" | "sms";
export interface Turn { role: "agent" | "user" | "system"; text: string; at: string }
export interface UsageReport { unit: "minute" | "conversation" | "message"; rawSeconds: number; connected: boolean; providerCostPaise: number; costParts?: CostParts }
/** What a call cost the platform, in paise, by item. stt, sarvamVoice and ai are paid to Sarvam; plivoVoice and phone to Plivo. */
export interface CostParts { stt: number; sarvamVoice: number; plivoVoice: number; /** Paid to ElevenLabs (Premium 1). */ elevenVoice?: number;
  /** Paid to Cartesia (Premium 2). */ cartesiaVoice?: number; /** Paid to Inworld (Premium 3). */ inworldVoice?: number;
  /** Characters each company spoke, to check against its own usage page. */ chars?: { sarvam: number; plivo: number; eleven: number; cartesia: number; inworld: number };
  /** Paid to Krisp for cleaning the caller's audio. */ krisp?: number; ai: number; phone: number; voices: "sarvam" | "plivo" | "eleven" | "cartesia" | "inworld" }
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
export interface FieldSpec {
  key: string; label: string; type: "yes_no" | "choice" | "date" | "number" | "rating" | "text"; options?: string[]; required?: boolean;
  /** Kept only when the caller's own words (or an answer they confirmed) back it. Otherwise the answer stays unknown. */
  proof?: boolean;
}
/** One test on a noted answer. Every test in a rule must hold. A missing answer never passes a test that needs one. */
export interface ResultCond { field: string; is?: string[]; atMost?: number; atLeast?: number; yes?: boolean; filled?: boolean; empty?: boolean }
/** `why` is the plain sentence shown beside the person; {field} is replaced by what they said. */
export interface ResultLogicRule { result: string; all: ResultCond[]; why?: string }
/**
 * Results worked out from the noted answers, not guessed. `keep` are results the caller's own words decide (call back, wrong number,
 * do not call): the call reader may still choose those. The first rule that holds gives the result; otherwise `fallback`.
 */
export interface ResultLogic { keep: string[]; rules: ResultLogicRule[]; fallback?: string; /** Results that email the business at once. */ alert?: string[] }
/** When a call result may be chosen. `group` says whether the business still has something to do. */
export interface ResultRule { group: "act" | "closed"; when: string; notWhen?: string; proof: boolean }
export interface AgentSnapshot {
  agentId: string; version: number; name: string; openingLine: string; instructions: string; languages: string[];
  /** Optional builder sections: what the call is about, how to sound, and what to always or never do. */
  overview?: string; style?: string; rules?: string;
  /** A voice chosen for one language, e.g. { hi: "sanchita_hi_interview" }. Others follow voiceId. */
  languageVoices?: Record<string, string>;
  voiceTuning?: { pace?: number; volume?: number; pitch?: number; expressiveness?: number; /** Live conversation: she listens while the person speaks, and each reply is spoken as one piece. */ streaming?: boolean; /** Waits through pauses and ignores "hmm" while the agent talks. */ smartTurns?: boolean };
  voiceId?: string; fields: FieldSpec[]; outcomes: string[]; maxDurationSec: number; transferNumber?: string;
  /** Plivo cleans background noise and voices off the caller's audio at this strength (60 to 100). Absent: off. */
  noiseCancellation?: number;
  /** Krisp removes background voices and noise from the caller's audio before the agent hears it (super admin's switch). */
  krisp?: boolean;
  /** Which AI writes the agent's replies (super admin's choice per business): a Sarvam model id, or "gemini". */
  llm?: string;
  /** Rules the business wrote per outcome; missing ones come from defaultRule(). */
  resultRules?: Record<string, ResultRule>;
  /** When set, results other than `keep` come from the noted answers. */
  resultLogic?: ResultLogic;
  knowledge: string[]; voicemail: "hangup" | "hangup_and_retry" | "leave_message";
}
export interface StartRequest { tenantId: string; conversationId: string; to: string; fromNumber?: string; agent: AgentSnapshot; vars: Record<string, string> }
