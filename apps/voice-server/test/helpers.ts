import { pcmToBytes, type ChatDelta, type ChatMessage, type VoiceProviders } from "@botbricks/voice-engine";
import type { AgentSnapshot, CallContext } from "@botbricks/channels";
import type { CallTransport } from "../src/engine";

export const agent = (over: Partial<AgentSnapshot> = {}): AgentSnapshot => ({
  agentId: "a1", version: 1, name: "Asha", openingLine: "Hi {{student_name}}, calling about your fee.", instructions: "Remind about the fee due and ask when they will pay.",
  languages: ["en"], fields: [
    { key: "will_pay", label: "Will pay", type: "yes_no" }, { key: "pay_date", label: "Pay date", type: "date" },
    { key: "mood", label: "Mood", type: "choice", options: ["happy", "upset"] }, { key: "rating", label: "Rating", type: "rating" },
  ], outcomes: ["promised", "refused", "callback"], maxDurationSec: 120, knowledge: ["Fee is Rs 5000 due on the 10th."], voicemail: "hangup", ...over,
});
export const ctx = (over: Partial<AgentSnapshot> = {}): CallContext => ({
  tenantId: "t1", conversationId: "conv1", to: "+919876543210", fromNumber: "+919000000000", agent: agent(over), vars: { student_name: "Ravi" }, businessName: "Sunrise School", recording: true,
});

export interface Fakes { providers: VoiceProviders; spoken: string[]; heard: number; chatCalls: ChatMessage[][]; stt: { texts: string[] }; chat: { replies: string[]; extraction: string } }
export function fakes(opts: { ttsSamples?: number; texts?: string[]; replies?: string[]; extraction?: string } = {}): Fakes {
  const f: Fakes = { providers: undefined as never, spoken: [], heard: 0, chatCalls: [], stt: { texts: opts.texts ?? ["I will pay on Monday"] }, chat: { replies: opts.replies ?? ["Thank you. When will you pay?"], extraction: opts.extraction ?? "{}" } };
  let replyIdx = 0;
  f.providers = {
    stt: { transcribe: async () => ({ text: f.stt.texts[Math.min(f.heard++, f.stt.texts.length - 1)] ?? "" }) },
    tts: { synthesize: async (text: string) => { f.spoken.push(text); return new Int16Array(opts.ttsSamples ?? 1600).fill(3000); } },
    chat: {
      model: "fake",
      async *stream(messages: ChatMessage[]): AsyncIterable<ChatDelta> {
        f.chatCalls.push(messages);
        if (messages[0]!.content.includes("analyse a phone call")) { yield { text: f.chat.extraction }; yield { usage: { input: 50, output: 20 } }; return; }
        const r = f.chat.replies[Math.min(replyIdx++, f.chat.replies.length - 1)]!;
        for (const part of r.match(/.{1,8}/gs) ?? []) yield { text: part };
        yield { usage: { input: 1000, output: 30 } };
      },
    },
  };
  return f;
}

export interface FakeTransport extends CallTransport { frames: { at: number; len: number }[]; clears: number; hangups: number }
export function transport(): FakeTransport {
  const t: FakeTransport = { frames: [], clears: 0, hangups: 0, sendFrame: (f) => { t.frames.push({ at: Date.now(), len: f.length }); }, clearAudio: () => { t.clears++; }, hangup: () => { t.hangups++; } };
  return t;
}

/** 20 ms of 16 kHz audio: a loud tone (speech) or silence. */
const tone = Int16Array.from({ length: 320 }, (_, i) => Math.round(9000 * Math.sin((i / 320) * Math.PI * 16)));
export const speechFrame = () => tone;
export const silenceFrame = () => new Int16Array(320);
/** The same frame as the bytes on the wire. */
export const wire = (pcm: Int16Array) => pcmToBytes(pcm).toString("base64");
export function feed(engine: { onAudio(p: Int16Array): void }, kind: "speech" | "silence", ms: number) {
  for (let i = 0; i < ms / 20; i++) engine.onAudio(kind === "speech" ? speechFrame() : silenceFrame());
}
