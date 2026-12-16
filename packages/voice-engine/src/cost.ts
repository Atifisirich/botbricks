/**
 * What a call costs the platform, worked out from what it actually used.
 *
 * Every number below is a price list entry read on 2026-11-19 and can be
 * changed with an environment variable when a price moves or a quote arrives.
 * Rupees, before 18% GST. Where two sources disagreed the dearer figure is the
 * default, so the meter errs on the side of showing a higher cost.
 */

import type { Usage } from './providers';

export interface RateCard {
  /** Sarvam speech-to-text, per minute of audio sent. */
  sttPerMinute: number;
  /** Sarvam Bulbul v4 Flash, per 1,000 characters. Sarvam's two pages say 1.00 and 2.00. */
  ttsPer1kChars: number;
  /** Sarvam Bulbul v3 (the all-language voices), per 1,000 characters. */
  ttsMultiPer1kChars: number;
  /** Plivo Koyal, per 1,000 characters (Plivo console, Dec 2026; its blog says per minute, about the same). */
  ttsKoyalPer1kChars: number;
  /** ElevenLabs Eleven v4 Turbo, per 1,000 characters: $0.04 pay-as-you-go (elevenlabs.io/pricing/api, Dec 2026). */
  ttsElevenPer1kChars: number;
  /** Cartesia Sonic, per 1,000 characters (1 credit a character). Default $0.05: the Pro plan's included credits (cartesia.ai/pricing, Dec 2026). */
  ttsCartesiaPer1kChars: number;
  /** Inworld, per 1,000 characters: pay-as-you-go $15 per million on TTS-2 Flash, $25 on TTS-2 (inworld.ai/pricing, Dec 2026). */
  ttsInworldPer1kChars: number;
  llmInputPerM: number;
  llmCachedPerM: number;
  llmOutputPerM: number;
  /** Phone provider's voice rate per minute. Plivo India: Rs 0.38 (Dec 2026). */
  telephonyPerMinute: number;
  /** Separate audio-streaming charge. Not confirmed for Plivo, so a cautious $0.0034 per minute is kept. */
  streamingPerMinute: number;
  /** Phone minutes are rounded up to this many seconds. Not confirmed for Plivo, so a whole minute is assumed. */
  telephonyStepSec: number;
}

/** 'gemini-notes' is full Flash, used to read a call afterwards. */
export type Brain = 'sarvam' | 'gemini' | 'gemini-notes';

const num = (v: string | undefined, fallback: number): number => {
  const n = Number(v);
  return v !== undefined && v !== '' && Number.isFinite(n) && n >= 0 ? n : fallback;
};

export function rateCard(brain: Brain, env: Record<string, string | undefined> = process.env): RateCard {
  const usdInr = num(env.USD_INR, 95);
  const sarvam = brain === 'sarvam';
  // Dollars per million tokens [in, cached, out]. 3.8 Flash doubles on 1 January 2027: set GEMINI_NOTES_USD then.
  const usd = brain === 'gemini-notes' ? (env.GEMINI_NOTES_USD?.split(',').map(Number) ?? [0.75, 0.075, 3.75]) : [0.3, 0.03, 2.5];
  return {
    sttPerMinute: num(env.VOICE_STT_INR_PER_MIN, 0.49),
    ttsPer1kChars: num(env.VOICE_TTS_INR_PER_1K, 2.0),
    ttsMultiPer1kChars: num(env.VOICE_TTS_MULTI_INR_PER_1K, 3.0),
    ttsKoyalPer1kChars: num(env.VOICE_TTS_KOYAL_INR_PER_1K, 0.65),
    ttsElevenPer1kChars: num(env.VOICE_TTS_ELEVEN_INR_PER_1K, 0.04 * usdInr),
    ttsCartesiaPer1kChars: num(env.VOICE_TTS_CARTESIA_INR_PER_1K, 0.05 * usdInr),
    ttsInworldPer1kChars: num(env.VOICE_TTS_INWORLD_INR_PER_1K, ((env.INWORLD_MODEL || "inworld-tts-2-flash").includes("flash") ? 0.015 : 0.025) * usdInr),
    // Sarvam 105B (introductory price, promised through the end of 2026): Rs 10 in, 0.25 cached, 25 out per million tokens.
    // Gemini 3.5 Flash-Lite: $0.30 in, $0.03 cached, $2.50 out per million tokens.
    llmInputPerM: num(env.VOICE_LLM_IN_INR_PER_M, sarvam ? 10 : usd[0]! * usdInr),
    llmCachedPerM: num(env.VOICE_LLM_CACHED_INR_PER_M, sarvam ? 0.25 : usd[1]! * usdInr),
    llmOutputPerM: num(env.VOICE_LLM_OUT_INR_PER_M, sarvam ? 25 : usd[2]! * usdInr),
    telephonyPerMinute: num(env.PLIVO_VOICE_INR_PER_MIN, 0.38),
    streamingPerMinute: num(env.PLIVO_STREAM_INR_PER_MIN, 0.0034 * usdInr),
    telephonyStepSec: num(env.PLIVO_BILLING_STEP_SEC, 60) || 60,
  };
}

export interface CostBreakdown {
  stt: number;
  tts: number;
  /** The share of tts spoken by Plivo's Koyal voices. */
  ttsPlivo: number;
  /** The share of tts spoken by ElevenLabs. */
  ttsEleven: number;
  /** The share of tts spoken by Cartesia. */
  ttsCartesia: number;
  /** The share of tts spoken by Inworld. The rest is Sarvam's. */
  ttsInworld: number;
  llm: number;
  phone: number;
  total: number;
  /** Phone minutes as billed (rounded up). */
  billedMinutes: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Rupees for a list of AI replies at one model's prices. */
export function llmRupees(tokens: { input: number; output: number; cached?: number }[], card: RateCard): number {
  return tokens.reduce((n, t) => n + (Math.max(0, t.input - (t.cached ?? 0)) * card.llmInputPerM + (t.cached ?? 0) * card.llmCachedPerM + t.output * card.llmOutputPerM) / 1_000_000, 0);
}

export function costOf(usage: Usage, card: RateCard): CostBreakdown {
  const stt = (usage.sttSeconds / 60) * card.sttPerMinute;
  const ttsEleven = ((usage.ttsElevenChars ?? 0) / 1000) * card.ttsElevenPer1kChars;
  const ttsCartesia = ((usage.ttsCartesiaChars ?? 0) / 1000) * card.ttsCartesiaPer1kChars;
  const ttsInworld = ((usage.ttsInworldChars ?? 0) / 1000) * card.ttsInworldPer1kChars;
  const tts = (usage.ttsChars / 1000) * card.ttsPer1kChars + (usage.ttsKoyalChars / 1000) * card.ttsKoyalPer1kChars + (usage.ttsMultiChars / 1000) * card.ttsMultiPer1kChars
    + ttsEleven + ttsCartesia + ttsInworld;
  const freshInput = Math.max(0, usage.llmInputTokens - usage.llmCachedTokens);
  const llm = (freshInput * card.llmInputPerM + usage.llmCachedTokens * card.llmCachedPerM + usage.llmOutputTokens * card.llmOutputPerM) / 1_000_000;
  const billedSeconds = usage.streamSeconds > 0 ? Math.ceil(usage.streamSeconds / card.telephonyStepSec) * card.telephonyStepSec : 0;
  const billedMinutes = billedSeconds / 60;
  const phone = billedMinutes * (card.telephonyPerMinute + card.streamingPerMinute);
  const ttsPlivo = (usage.ttsKoyalChars / 1000) * card.ttsKoyalPer1kChars;
  return { stt: r2(stt), tts: r2(tts), ttsPlivo: r2(ttsPlivo), ttsEleven: r2(ttsEleven), ttsCartesia: r2(ttsCartesia), ttsInworld: r2(ttsInworld), llm: r2(llm), phone: r2(phone), total: r2(stt + tts + llm + phone), billedMinutes };
}
