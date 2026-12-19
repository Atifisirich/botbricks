import { backupVoiceFor, CARTESIA_PREFIX, ELEVEN_PREFIX, flashVoiceFor, INWORLD_PREFIX, KOYAL_PREFIX, koyalLanguage, MULTI_PREFIX, vendorVoiceId } from "@botbricks/channels";
import type { TtsProvider, TtsStreamProvider } from "@botbricks/voice-engine";
import { englishNumbers } from "./numbers";

/**
 * The language to tell Plivo. Each Plivo voice is made for one language and refuses any other, so an English voice
 * chosen to read Telugu (Plivo has no female Telugu voice) is told "English" and given the Telugu text as it is.
 */
export function plivoLanguage(speaker: string, language: string): string {
  const own = koyalLanguage(speaker);
  return own && own !== language.slice(0, 2).toLowerCase() ? `${own}-IN` : language;
}

/**
 * The text to send Plivo. A Hindi voice (Meera, say) speaking an English sentence is told "Hindi", and reads the digits in
 * "out of 5" as "paanch": its numbers are written as English words (19 Dec).
 */
export function plivoText(speaker: string, language: string, text: string): string {
  const told = plivoLanguage(speaker, language).slice(0, 2);
  return language.slice(0, 2).toLowerCase() === "en" && told !== "en" ? englishNumbers(text, told) : text;
}

/** The premium companies (ElevenLabs, Cartesia, Inworld), each set up only when its key is on the server. */
export interface Premium<T> { eleven?: T; cartesia?: T; inworld?: T }
const PREMIUM_PREFIXES = [["eleven", ELEVEN_PREFIX], ["cartesia", CARTESIA_PREFIX], ["inworld", INWORLD_PREFIX]] as const;
const premiumFor = (speaker: string) => PREMIUM_PREFIXES.find(([, p]) => speaker.startsWith(p));

/**
 * Sends each sentence to the vendor its voice belongs to: "koyal:<id>" to Plivo, "eleven:", "cartesia:" and "inworld:" to
 * those companies, anything else to Sarvam's live-call model (bulbul:v4-flash). An older all-language "multi:<name>"
 * voice is spoken by a v4-flash voice of that language. If any other company is off or fails, Sarvam says the sentence
 * in a voice of the same gender, so a call never goes silent.
 */
export function routedTts(sarvam: TtsProvider, plivo: TtsProvider | undefined, log?: (msg: string, extra?: unknown) => void, eleven?: TtsProvider, more: Omit<Premium<TtsProvider>, "eleven"> = {}): TtsProvider {
  const premium: Premium<TtsProvider> = { eleven, ...more };
  return {
    async synthesize(text, opts, signal) {
      const lang = opts.language.slice(0, 2).toLowerCase();
      const backup = () => sarvam.synthesize(text, { ...opts, speaker: flashVoiceFor(backupVoiceFor(opts.speaker), lang) }, signal);
      const p = premiumFor(opts.speaker);
      if (p) {
        const [company, prefix] = p, vendor = premium[company];
        if (!vendor) return backup();
        try { return await vendor.synthesize(text, { ...opts, speaker: vendorVoiceId(opts.speaker.slice(prefix.length)) }, signal); } catch (e) {
          if (signal?.aborted) throw e;
          log?.(`${company} voice failed, using sarvam`, e instanceof Error ? e.message : e);
          return backup();
        }
      }
      if (opts.speaker.startsWith(MULTI_PREFIX)) return sarvam.synthesize(text, { ...opts, speaker: flashVoiceFor(opts.speaker, lang) }, signal);
      if (!opts.speaker.startsWith(KOYAL_PREFIX)) return sarvam.synthesize(text, opts, signal);
      // The backup keeps the gender, so a fallback sentence does not sound like a different agent.
      if (!plivo) return backup();
      try {
        return await plivo.synthesize(plivoText(opts.speaker, opts.language, text), { ...opts, language: plivoLanguage(opts.speaker, opts.language), speaker: opts.speaker.slice(KOYAL_PREFIX.length) }, signal);
      } catch (e) {
        if (signal?.aborted) throw e;
        log?.("plivo voice failed, using sarvam", e instanceof Error ? e.message : e);
        return backup();
      }
    },
  };
}

/**
 * The live voice for a reply, over the connection of the company the voice belongs to: a premium company, Plivo
 * (Koyal) or Sarvam. A company that is not set up here is replaced by a Sarvam voice of the same gender.
 */
export function routedTtsStream(sarvam: TtsStreamProvider, eleven?: TtsStreamProvider, plivo?: TtsStreamProvider, more: Omit<Premium<TtsStreamProvider>, "eleven"> = {}): TtsStreamProvider {
  const premium: Premium<TtsStreamProvider> = { eleven, ...more };
  return {
    open(opts, handlers, signal) {
      const backup = () => sarvam.open({ ...opts, speaker: flashVoiceFor(backupVoiceFor(opts.speaker), opts.language.slice(0, 2).toLowerCase()) }, handlers, signal);
      if (opts.speaker.startsWith(KOYAL_PREFIX)) {
        if (plivo) {
          const live = plivo.open({ ...opts, language: plivoLanguage(opts.speaker, opts.language), speaker: opts.speaker.slice(KOYAL_PREFIX.length) }, handlers, signal);
          return { push: (t) => live.push(plivoText(opts.speaker, opts.language, t)), flush: () => live.flush(), finish: () => live.finish(), close: () => live.close() };
        }
        return backup();
      }
      const p = premiumFor(opts.speaker);
      if (!p) return sarvam.open(opts, handlers, signal);
      const vendor = premium[p[0]];
      return vendor ? vendor.open({ ...opts, speaker: vendorVoiceId(opts.speaker.slice(p[1].length)) }, handlers, signal) : backup();
    },
  };
}
