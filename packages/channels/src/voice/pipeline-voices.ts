/**
 * Voices for our own pipeline. Speech is Plivo's Koyal (read from the Voice Studio and docs on 7 Dec 2026), with
 * Sarvam where Koyal has nothing (Malayalam, Punjabi, female Telugu) and as the backup when Plivo fails.
 * A Koyal voice speaks ONE language (Plivo rejects any other). An agent with several languages therefore uses one of
 * Sarvam's bulbul:v3 speakers, which speak them all. Female Telugu costs more and is offered to a client only when the
 * platform admin switches it on for them.
 */
import type { VoiceInfo } from "./provider";
import { SARVAM_DEFAULT_VOICE_ID, SARVAM_LANGUAGES } from "./sarvam-agents";

export const KOYAL_PREFIX = "koyal:";
/** One speaker for every language (Sarvam bulbul:v3). */
export const MULTI_PREFIX = "multi:";
export const MULTI_MALE = `${MULTI_PREFIX}shubh`;
export const MULTI_FEMALE = `${MULTI_PREFIX}ishita`;

type Koyal = [id: string, name: string, gender: "female" | "male", lang: string, language: string];
/** The first voice listed for a language is the one used when the agent has no voice of its own. */
const KOYAL: Koyal[] = [
  ["3gVUACYdS3ibtu8qPruB", "Prerna", "female", "en", "English"],
  ["H25SvwivznBqsIx1R7hX", "Nisha", "female", "en", "English"],
  ["34AUgJTl9p1TLO99Mc7E", "Karan", "male", "en", "English"],
  ["vGOW5Fzss7kzS9IxCObo", "Aarav", "male", "en", "English"],
  ["Hiqcy02wuf8a4sCMcdNO", "Ritika", "female", "hi", "Hindi"],
  ["6uWzc4xFj31t4jNJUaED", "Meera", "female", "hi", "Hindi"],
  ["OmziUEKO4d83QuGMo3bP", "Aman", "male", "hi", "Hindi"],
  ["nzWUWk5ShuIYGSosxESk", "Ishaan", "male", "hi", "Hindi"],
  ["cXEjlQTYG6DCOlWVjGe9", "Pavan", "male", "te", "Telugu"],
  ["v2jq1LG20JPbAVrlTWmZ", "Abhiram", "male", "te", "Telugu"],
  ["wDPugzmr5HSlFv9MaXk0", "Nandhini", "female", "ta", "Tamil"],
  ["4YwYWODqig98puWmLYRz", "Kathir", "male", "ta", "Tamil"],
  ["iNhbJlZPe4LFctxRtJPD", "Bhavana", "female", "kn", "Kannada"],
  ["Ba1rbMwhlf3aXyxKB99Q", "Spoorthi", "female", "kn", "Kannada"],
  ["JlZpUKXSnAs3C1qmfJR8", "Pradeep", "male", "kn", "Kannada"],
  ["KCWPtNGDMOQ5bI9SiaIm", "Sanika", "female", "mr", "Marathi"],
  ["KYAauPOeeH6Xkcy9YBA7", "Akshay", "male", "mr", "Marathi"],
  ["cZncSKHriH32h4IKwAF1", "Debasmita", "female", "bn", "Bengali"],
  ["vxMrWeHTjRflUziEla6E", "Subhankar", "male", "bn", "Bengali"],
  ["xHCIssLpg7mFHuxJAl5D", "Hiren", "male", "gu", "Gujarati"],
  ["9ZCJ1Lca7nXQprCrubMG", "Nirav", "male", "gu", "Gujarati"],
];

/** Sarvam voices that sound right on calls. Telugu is a male one: the backup must not bring in a female voice a client does not have. */
const SARVAM_CALL_VOICES: Record<string, string> = { en: "aparna_en_edtech", hi: "sanchita_hi_interview", te: "tarun_te_narration" };

const FEMALE_TELUGU: [id: string, name: string][] = [
  ["kavitha_te_narration", "Kavitha"],
  ["kavitha_te_conversation", "Kavitha, conversational"],
  ["pooja_te_conversation", "Pooja"],
];
export const isFemaleTeluguVoice = (voiceId: string | undefined): boolean => FEMALE_TELUGU.some(([id]) => id === voiceId);
/** platform_settings key that is `true` when the platform admin allows female Telugu voices for a client. */
export const femaleTeluguKey = (tenantId: string) => `female_telugu:${tenantId}`;

/** A female voice speaking Telugu, which needs the platform admin's permission. */
export const needsFemaleTelugu = (voiceId: string | undefined, languages: string[]): boolean =>
  isFemaleTeluguVoice(voiceId) || (voiceId === MULTI_FEMALE && languages.includes("te"));

/**
 * The single voice for a call in several languages. A female choice stays female, except that Telugu keeps to the male
 * voice unless a female Telugu voice (only possible when permitted) was chosen.
 */
export function multilingualVoice(chosen: string | undefined, languages: string[]): string {
  if (chosen?.startsWith(MULTI_PREFIX)) return chosen;
  const female = KOYAL.some((k) => KOYAL_PREFIX + k[0] === chosen && k[2] === "female");
  return isFemaleTeluguVoice(chosen) || (female && !languages.includes("te")) ? MULTI_FEMALE : MULTI_MALE;
}

/** Sarvam speaker for a language, "" meaning the model's own default. */
export const sarvamVoiceFor = (lang: string): string => SARVAM_CALL_VOICES[lang] ?? "";

/** The voice to use when none is chosen: Koyal where it speaks the language, else Sarvam. */
export function defaultVoiceFor(lang: string): string {
  const v = KOYAL.find((k) => k[3] === lang);
  return v ? KOYAL_PREFIX + v[0] : sarvamVoiceFor(lang);
}

/** False only for a Koyal voice asked to speak a language it does not have. */
export function voiceSpeaks(voiceId: string, lang: string): boolean {
  if (!voiceId.startsWith(KOYAL_PREFIX)) return true;
  const v = KOYAL.find((k) => KOYAL_PREFIX + k[0] === voiceId);
  return !!v && v[3] === lang;
}

export function pipelineVoices(opts: { femaleTelugu?: boolean } = {}): VoiceInfo[] {
  return [
    { id: SARVAM_DEFAULT_VOICE_ID, name: "Automatic (picks a voice for the language)", languages: SARVAM_LANGUAGES },
    { id: MULTI_MALE, name: "Shubh (male, all languages)", languages: SARVAM_LANGUAGES },
    { id: MULTI_FEMALE, name: "Ishita (female, all languages)", languages: SARVAM_LANGUAGES },
    ...KOYAL.map(([id, name, gender, lang, language]) => ({ id: KOYAL_PREFIX + id, name: `${name} (${gender}, ${language})`, languages: [lang] })),
    ...(opts.femaleTelugu ? FEMALE_TELUGU.map(([id, name]) => ({ id, name: `${name} (female, Telugu)`, languages: ["te", "en"] })) : []),
  ];
}
