import { backupVoiceFor, KOYAL_PREFIX, MULTI_PREFIX } from "@botbricks/channels";
import type { TtsProvider } from "@botbricks/voice-engine";

/**
 * Sends each sentence to the vendor its voice belongs to: "koyal:<id>" to Plivo, "multi:<name>" to Sarvam's
 * all-language model, anything else to Sarvam.
 * If Plivo is off or fails, Sarvam says the sentence instead, so a call never goes silent.
 */
export function routedTts(sarvam: TtsProvider, plivo: TtsProvider | undefined, log?: (msg: string, extra?: unknown) => void, multi: TtsProvider = sarvam): TtsProvider {
  return {
    async synthesize(text, opts, signal) {
      if (opts.speaker.startsWith(MULTI_PREFIX)) return multi.synthesize(text, { ...opts, speaker: opts.speaker.slice(MULTI_PREFIX.length) }, signal);
      if (!opts.speaker.startsWith(KOYAL_PREFIX)) return sarvam.synthesize(text, opts, signal);
      // The backup keeps the gender, so a fallback sentence does not sound like a different agent.
      const backup = () => multi.synthesize(text, { ...opts, speaker: backupVoiceFor(opts.speaker).slice(MULTI_PREFIX.length) }, signal);
      if (!plivo) return backup();
      try {
        return await plivo.synthesize(text, { ...opts, speaker: opts.speaker.slice(KOYAL_PREFIX.length) }, signal);
      } catch (e) {
        if (signal?.aborted) throw e;
        log?.("plivo voice failed, using sarvam", e instanceof Error ? e.message : e);
        return backup();
      }
    },
  };
}
