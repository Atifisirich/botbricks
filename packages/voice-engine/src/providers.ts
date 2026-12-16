/**
 * The three things a voice agent needs from outside, as small interfaces:
 * listening (speech to text), thinking (a chat model) and speaking (text to
 * speech). The call engine only knows these shapes, so Sarvam, Gemini or a
 * test double can be swapped in without touching the conversation logic.
 */

import type { Pcm } from './audio';

export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string }

export interface TokenUsage {
  input: number;
  output: number;
  /** Input tokens that were served from the provider's cache, when it says. */
  cached?: number;
  /** True when the provider gave no numbers and these are a guess from text length. */
  estimated?: boolean;
}

export type ChatDelta = { text: string; usage?: undefined } | { text?: undefined; usage: TokenUsage };

export interface SttResult { text: string; language?: string }

export interface SttProvider {
  /** `rate` is the sample rate of `pcm`. `hints` are names and terms worth getting right. */
  transcribe(pcm: Pcm, rate: number, opts: { language: string; hints?: string[] }, signal?: AbortSignal): Promise<SttResult>;
}

/** How an agent wants its voice to sound. Plivo can change pace and volume only; Sarvam all four. */
export interface VoiceTuning { pace?: number; volume?: number; pitch?: number; expressiveness?: number }

/** Live listening: the person's words are sent as they are spoken, so the text is nearly ready when they stop. */
export interface SttStreamSession {
  /** Samples of the call audio, at the rate the session was opened for. */
  send(pcm: Pcm): void;
  /** The person has stopped. The final words, or undefined if the live connection failed or took too long. */
  finish(timeoutMs: number): Promise<SttResult | undefined>;
  close(): void;
}
export interface SttStreamProvider {
  open(opts: { language: string; hints?: string[]; rate: number }, handlers: { /** Words heard so far, while the person is still speaking. */ partial?(text: string): void }, signal?: AbortSignal): SttStreamSession;
}

/** What a spoken reply sends back while it is being made. Audio is 16-bit little-endian PCM at the rate asked for. */
export interface TtsStreamHandlers {
  audio(pcm: Uint8Array): void;
  /** Everything pushed has been spoken. */
  done(): void;
  /** The voice could not be reached or broke off. Whatever audio was already given is all there will be. */
  fail(error: unknown): void;
}
export interface TtsStreamSession {
  /** Text to speak next. It joins what came before, so the voice keeps one tone. */
  push(text: string): void;
  /** Speak what has been pushed so far without waiting for more. */
  flush(): void;
  /** No more text is coming. */
  finish(): void;
  /** Stop at once (the person spoke, or the call ended). */
  close(): void;
}
/** A voice that takes a whole reply as it is written, over one open connection. */
export interface TtsStreamProvider {
  open(opts: { language: string; speaker: string; rate: number; tune?: VoiceTuning }, handlers: TtsStreamHandlers, signal?: AbortSignal): TtsStreamSession;
}

export interface TtsProvider {
  /** Returns bare samples at exactly `rate`. */
  synthesize(text: string, opts: { language: string; speaker: string; rate: number; tune?: VoiceTuning }, signal?: AbortSignal): Promise<Pcm>;
}

export interface ChatProvider {
  readonly model: string;
  /** Yields text as it is written, then one usage entry at the end. */
  stream(messages: ChatMessage[], signal?: AbortSignal): AsyncIterable<ChatDelta>;
}

export interface VoiceProviders { stt: SttProvider; tts: TtsProvider; chat: ChatProvider;
  /** Live voice: one connection per reply. Used only for agents that have it switched on. */
  ttsStream?: TtsStreamProvider;
  /** Live listening, for agents that have live conversation switched on. */
  sttStream?: SttStreamProvider;
  /** Writes down the answers after the call. Needs far more room than a spoken reply. */
  notes?: ChatProvider }

/** What one call used, in the units the providers bill in. Measured, so the real cost can be worked out. */
export interface Usage {
  /** Seconds of caller speech sent to speech-to-text. */
  sttSeconds: number;
  /** Characters sent to Sarvam text-to-speech. */
  ttsChars: number;
  /** Characters spoken by Plivo's Koyal voices, which cost less. */
  ttsKoyalChars: number;
  /** Characters spoken by Sarvam's all-language voices (bulbul:v3), which cost the most. */
  ttsMultiChars: number;
  /** Characters spoken by ElevenLabs voices (Eleven v4 Turbo). */
  ttsElevenChars: number;
  /** Characters spoken by Cartesia voices (Premium 2). */
  ttsCartesiaChars: number;
  /** Characters spoken by Inworld voices (Premium 3). */
  ttsInworldChars: number;
  llmInputTokens: number;
  llmOutputTokens: number;
  llmCachedTokens: number;
  /** Seconds of call audio streamed through the phone provider (the whole call). */
  streamSeconds: number;
  /** True if any token count above was estimated rather than reported. */
  llmEstimated: boolean;
}

export const emptyUsage = (): Usage => ({ sttSeconds: 0, ttsChars: 0, ttsKoyalChars: 0, ttsMultiChars: 0, ttsElevenChars: 0, ttsCartesiaChars: 0, ttsInworldChars: 0, llmInputTokens: 0, llmOutputTokens: 0, llmCachedTokens: 0, streamSeconds: 0, llmEstimated: false });

/** Rough token count for when a provider reports none: about 3.5 characters per token for English, fewer for Indian scripts. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3);
}
