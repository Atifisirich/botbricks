import { backupVoiceFor, ELEVEN_PREFIX, flashVoiceFor, KOYAL_PREFIX, koyalLanguage, MULTI_PREFIX } from "@botbricks/channels";
import type { TtsProvider, TtsStreamProvider } from "@botbricks/voice-engine";

/**
 * The language to tell Plivo. Each Plivo voice is made for one language and refuses any other, so an English voice
 * chosen to read Telugu (Plivo has no female Telugu voice) is told "English" and given the Telugu text as it is.
 */
export function plivoLanguage(speaker: string, language: string): string {
  const own = koyalLanguage(speaker);
  return own && own !== language.slice(0, 2).toLowerCase() ? `${own}-IN` : language;
}

/**
 * Sends each sentence to the vendor its voice belongs to: "koyal:<id>" to Plivo, anything else to Sarvam's live-call
 * model (bulbul:v4-flash). An older all-language "multi:<name>" voice is spoken by a v4-flash voice of that language.
 * If Plivo is off or fails, Sarvam says the sentence instead, so a call never goes silent.
 */
export function routedTts(sarvam: TtsProvider, plivo: TtsProvider | undefined, log?: (msg: string, extra?: unknown) => void, eleven?: TtsProvider): TtsProvider {
  return {
    async synthesize(text, opts, signal) {
      const lang = opts.language.slice(0, 2).toLowerCase();
      if (opts.speaker.startsWith(ELEVEN_PREFIX)) {
        // ElevenLabs, with a Sarvam voice of the same gender if it is not set up or fails.
        const backup = () => sarvam.synthesize(text, { ...opts, speaker: flashVoiceFor(backupVoiceFor(opts.speaker), lang) }, signal);
        if (!eleven) return backup();
        try { return await eleven.synthesize(text, { ...opts, speaker: opts.speaker.slice(ELEVEN_PREFIX.length) }, signal); } catch (e) {
          if (signal?.aborted) throw e;
          log?.("elevenlabs voice failed, using sarvam", e instanceof Error ? e.message : e);
          return backup();
        }
      }
      if (opts.speaker.startsWith(MULTI_PREFIX)) return sarvam.synthesize(text, { ...opts, speaker: flashVoiceFor(opts.speaker, lang) }, signal);
      if (!opts.speaker.startsWith(KOYAL_PREFIX)) return sarvam.synthesize(text, opts, signal);
      // The backup keeps the gender, so a fallback sentence does not sound like a different agent.
      const backup = () => sarvam.synthesize(text, { ...opts, speaker: flashVoiceFor(backupVoiceFor(opts.speaker), lang) }, signal);
      if (!plivo) return backup();
      try {
        return await plivo.synthesize(text, { ...opts, language: plivoLanguage(opts.speaker, opts.language), speaker: opts.speaker.slice(KOYAL_PREFIX.length) }, signal);
      } catch (e) {
        if (signal?.aborted) throw e;
        log?.("plivo voice failed, using sarvam", e instanceof Error ? e.message : e);
        return backup();
      }
    },
  };
}

/**
 * The live voice for a reply, over the connection of the company the voice belongs to: ElevenLabs, Plivo (Koyal) or
 * Sarvam. A company that is not set up here is replaced by a Sarvam voice of the same gender.
 */
export function routedTtsStream(sarvam: TtsStreamProvider, eleven?: TtsStreamProvider, plivo?: TtsStreamProvider): TtsStreamProvider {
  return {
    open(opts, handlers, signal) {
      if (opts.speaker.startsWith(KOYAL_PREFIX)) {
        if (plivo) return plivo.open({ ...opts, language: plivoLanguage(opts.speaker, opts.language), speaker: opts.speaker.slice(KOYAL_PREFIX.length) }, handlers, signal);
        return sarvam.open({ ...opts, speaker: flashVoiceFor(backupVoiceFor(opts.speaker), opts.language.slice(0, 2).toLowerCase()) }, handlers, signal);
      }
      if (!opts.speaker.startsWith(ELEVEN_PREFIX)) return sarvam.open(opts, handlers, signal);
      if (eleven) return eleven.open({ ...opts, speaker: opts.speaker.slice(ELEVEN_PREFIX.length) }, handlers, signal);
      return sarvam.open({ ...opts, speaker: flashVoiceFor(backupVoiceFor(opts.speaker), opts.language.slice(0, 2).toLowerCase()) }, handlers, signal);
    },
  };
}
