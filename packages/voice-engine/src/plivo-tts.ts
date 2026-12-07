/**
 * Plivo's Koyal as the agent's voice (text-to-speech). Plain `fetch`. Docs read on 2026-12-07:
 *   plivo.com/docs/models/text-to-speech/api/batch
 * The reply body is the bare 16-bit little-endian samples at the rate asked for.
 */

import type { Pcm } from "./audio";
import type { TtsProvider, VoiceTuning } from "./providers";

export class PlivoTtsError extends Error {
  constructor(message: string, readonly status?: number) { super(message); this.name = "PlivoTtsError"; }
}

export interface PlivoTtsConfig {
  authId: string;
  authToken: string;
  apiBase?: string;
  /** 0.7 to 1.2; 1 is normal speed. */
  pace?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

const RATES = [8000, 16000, 22050, 24000, 32000, 44100, 48000];

/** Koyal takes "hi", "te" and so on, but wants the country for English. */
const language = (code: string) => (code.startsWith("en") ? "en-IN" : code.split("-")[0]!);

export class PlivoTts implements TtsProvider {
  constructor(private readonly cfg: PlivoTtsConfig) {}

  /** `speaker` is a Koyal voice id. */
  async synthesize(text: string, opts: { language: string; speaker: string; rate: number; tune?: VoiceTuning }, signal?: AbortSignal): Promise<Pcm> {
    const pace = opts.tune?.pace ?? this.cfg.pace, volume = opts.tune?.volume;
    if (!RATES.includes(opts.rate)) throw new PlivoTtsError(`Plivo cannot produce ${opts.rate} Hz audio`);
    const url = `${(this.cfg.apiBase ?? "https://api.plivo.com").replace(/\/$/, "")}/v1/Account/${encodeURIComponent(this.cfg.authId)}/TTS/`;
    const res = await (this.cfg.fetchImpl ?? fetch)(url, {
      method: "POST",
      headers: { Authorization: `Basic ${Buffer.from(`${this.cfg.authId}:${this.cfg.authToken}`).toString("base64")}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        voice_id: opts.speaker, text: text.slice(0, 2400), model_id: "koyal-v1", language: language(opts.language),
        output_format: { container: "raw", encoding: "pcm_s16le", sample_rate: opts.rate },
        ...(pace ? { pace: Math.min(1.2, Math.max(0.7, pace)) } : {}),
        ...(volume ? { volume: Math.min(2, Math.max(0.5, volume)) } : {}),
      }),
      // Short: if Plivo is slow the caller is already waiting, and the backup voice still has to speak.
      signal: AbortSignal.any([signal, AbortSignal.timeout(this.cfg.timeoutMs ?? 6_000)].filter((s): s is AbortSignal => !!s)),
    });
    if (!res.ok) throw new PlivoTtsError(`Plivo text-to-speech failed (${res.status}): ${(await res.text().catch(() => "")).slice(0, 200)}`, res.status);
    const bytes = Buffer.from(await res.arrayBuffer());
    const pcm = new Int16Array(bytes.length >> 1);
    for (let i = 0; i < pcm.length; i++) pcm[i] = bytes.readInt16LE(i * 2);
    if (!pcm.length) throw new PlivoTtsError("Plivo text-to-speech returned no audio");
    return pcm;
  }
}
