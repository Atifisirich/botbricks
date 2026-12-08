/**
 * Voices for our own pipeline. Speech is Plivo's Koyal (read from the Voice Studio and docs on 7 Dec 2026), with
 * Sarvam where Koyal has nothing (Malayalam, Punjabi, female Telugu) and as the backup when Plivo fails.
 * A Koyal voice speaks ONE language (Plivo rejects any other), so a call that changes language changes voice, always
 * keeping the same gender. Sarvam is used only where Koyal has no voice of that gender (female Telugu), as the backup
 * when Plivo fails, and for the two all-language voices a client can pick to keep one voice throughout. Female Telugu
 * costs more and is allowed only when the platform admin switches it on for the client.
 */
import type { VoiceInfo } from "./provider";
import { SARVAM_DEFAULT_VOICE_ID, SARVAM_LANGUAGES } from "./sarvam-agents";

export const KOYAL_PREFIX = "koyal:";
/** One speaker for every language (Sarvam bulbul:v3). */
export const MULTI_PREFIX = "multi:";
export const MULTI_MALE = `${MULTI_PREFIX}shubh`;
export const MULTI_FEMALE = `${MULTI_PREFIX}ishita`;

/** Sarvam bulbul:v3 speakers. Each speaks every language, so a call keeps one voice. */
const SARVAM_V3: Record<"female" | "male", string[]> = {
  female: ["ishita", "ritu", "priya", "neha", "pooja", "simran", "kavya", "shreya", "roopa", "tanya", "shruti", "suhani", "kavitha", "rupali"],
  male: ["shubh", "aditya", "rahul", "rohan", "amit", "dev", "ratan", "varun", "manan", "sumit", "kabir", "aayan", "ashutosh", "advait", "anand", "tarun", "sunny", "mani", "gokul", "vijay", "mohit", "rehan", "soham"],
};
/**
 * Sarvam's newer call voices (bulbul:v4-flash). Each speaks one language, so a set gives one voice per language, all
 * the same gender. "set:edcruiter" is exactly what Edcruiter's screening calls use.
 */
export const SET_PREFIX = "set:";
const SETS: Record<string, { name: string; gender: "female" | "male"; voices: Record<string, string> }> = {
  [`${SET_PREFIX}edcruiter`]: { name: "Aparna, Sanchita, Kavitha (female, call voices)", gender: "female", voices: { en: "aparna_en_edtech", hi: "sanchita_hi_interview", te: "kavitha_te_narration" } },
  [`${SET_PREFIX}ishita`]: { name: "Ishita, Pooja (female, call voices)", gender: "female", voices: { en: "ishita_en_customer", hi: "ishita_hi_edtech", te: "pooja_te_conversation" } },
  [`${SET_PREFIX}simran`]: { name: "Simran, Kavitha (female, call voices, chatty)", gender: "female", voices: { en: "simran_en_conversation", hi: "simran_hi_conversation", te: "kavitha_te_conversation" } },
  [`${SET_PREFIX}male`]: { name: "Dev, Rahul, Tarun (male, call voices)", gender: "male", voices: { en: "dev_en_conversational", hi: "rahul_hi_conversational", te: "tarun_te_narration" } },
};
export const CALL_VOICE_FEMALE = `${SET_PREFIX}edcruiter`;

/** Sarvam's best voices for calls (bulbul:v4-flash), each speaking one language. Genders are read from the names. */
const SARVAM_BEST: [id: string, name: string, gender: "female" | "male", lang: string][] = [
  ["aparna_en_edtech", "Aparna", "female", "en"], ["ishita_en_customer", "Ishita", "female", "en"], ["simran_en_conversation", "Simran", "female", "en"],
  ["dev_en_conversational", "Dev", "male", "en"], ["shubh_en_narration", "Shubh", "male", "en"],
  ["sanchita_hi_interview", "Sanchita", "female", "hi"], ["ishita_hi_edtech", "Ishita", "female", "hi"], ["simran_hi_conversation", "Simran", "female", "hi"], ["ritu_hi_conversation", "Ritu", "female", "hi"],
  ["rahul_hi_conversational", "Rahul", "male", "hi"], ["aditya_hi_conversational", "Aditya", "male", "hi"],
  ["kavitha_te_narration", "Kavitha", "female", "te"], ["kavitha_te_conversation", "Kavitha, chatty", "female", "te"], ["pooja_te_conversation", "Pooja", "female", "te"], ["tarun_te_narration", "Tarun", "male", "te"],
  ["chaitra_kn_conversation", "Chaitra", "female", "kn"], ["chetan_kn_conversation", "Chetan", "male", "kn"],
  ["gokul_ta_narration", "Gokul", "male", "ta"], ["vijay_ta_narration", "Vijay", "male", "ta"],
];
export interface LanguageVoice { id: string; name: string; gender: "female" | "male"; vendor: "Sarvam" | "Plivo"; best: boolean }
export const CALL_VOICE_MALE = `${SET_PREFIX}male`;
const multiGender = (voiceId: string | undefined): "female" | "male" | undefined =>
  (voiceId && SETS[voiceId]?.gender) || (["female", "male"] as const).find((g) => SARVAM_V3[g].some((n) => MULTI_PREFIX + n === voiceId));
const title = (n: string) => n[0]!.toUpperCase() + n.slice(1);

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

export type Gender = "female" | "male";

/** The gender an agent speaks with. Automatic is female, except with Telugu, where Koyal's voices are male. */
export function voiceGender(chosen: string | undefined, languages: string[]): Gender {
  if (isFemaleTeluguVoice(chosen)) return "female";
  const best = SARVAM_BEST.find((v) => v[0] === chosen);
  if (best) return best[2];
  const multi = multiGender(chosen);
  if (multi) return multi;
  const k = KOYAL.find((v) => KOYAL_PREFIX + v[0] === chosen);
  return k ? k[2] : languages.includes("te") ? "male" : "female";
}

/** A female voice speaking Telugu, which needs the platform admin's permission. */
export const needsFemaleTelugu = (voiceId: string | undefined, languages: string[]): boolean =>
  isFemaleTeluguVoice(voiceId) || (languages.includes("te") && voiceGender(voiceId, languages) === "female");

const FEMALE_TELUGU_DEFAULT = "kavitha_te_conversation";

/**
 * The voice that speaks one language of a call. The chosen voice where it can; otherwise a Koyal voice of the same
 * gender; Sarvam only where Koyal has none.
 */
export function voiceForLanguage(chosen: string | undefined, lang: string, languages: string[]): string {
  if (chosen?.startsWith(MULTI_PREFIX)) return chosen;
  const set = chosen ? SETS[chosen] : undefined;
  if (set) return set.voices[lang] ?? (set.gender === "female" ? MULTI_FEMALE : MULTI_MALE);
  const gender = voiceGender(chosen, languages);
  const own = KOYAL.find((v) => KOYAL_PREFIX + v[0] === chosen);
  if (own && own[3] === lang) return chosen!;
  if (lang === "te" && isFemaleTeluguVoice(chosen)) return chosen!;
  const k = KOYAL.find((v) => v[3] === lang && v[2] === gender);
  if (k) return KOYAL_PREFIX + k[0];
  if (lang === "te" && gender === "female") return FEMALE_TELUGU_DEFAULT;
  return gender === "female" ? MULTI_FEMALE : MULTI_MALE;
}

/** The all-language voice of the same gender: what speaks when Plivo cannot. */
export const backupVoiceFor = (voiceId: string): string => (voiceGender(voiceId, []) === "male" ? MULTI_MALE : MULTI_FEMALE);

/** Name and vendor of a voice, for showing which voice speaks which language. */
export function voiceLabel(voiceId: string): { name: string; vendor: "Plivo" | "Sarvam" } {
  const k = KOYAL.find((v) => KOYAL_PREFIX + v[0] === voiceId);
  if (k) return { name: k[1], vendor: "Plivo" };
  const female = FEMALE_TELUGU.find(([id]) => id === voiceId);
  const name = female ? female[1].split(",")[0]! : voiceId.startsWith(MULTI_PREFIX) ? title(voiceId.slice(MULTI_PREFIX.length)) : /^[a-z]+_[a-z]{2,4}_/.test(voiceId) ? title(voiceId.split("_")[0]!) : voiceId;
  return { name, vendor: "Sarvam" };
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

/**
 * Who speaks on a business's calls, chosen by the platform admin. "plivo" (the default) is the set of rules above;
 * "sarvam" has one Sarvam voice speak every language, which costs more. Phone calls go through Plivo either way.
 */
export type VoiceEngine = "plivo" | "sarvam";
export const VOICE_ENGINE_DEFAULT_KEY = "voice_engine";
export const voiceEngineKey = (tenantId: string) => `voice_engine:${tenantId}`;

/** The agent's own set of call voices; any other choice (older Sarvam voices included) is replaced by call voices of the same gender. */
export const sarvamEngineVoice = (voiceId: string | undefined, languages: string[]): string =>
  voiceId && SETS[voiceId] ? voiceId : voiceGender(voiceId, languages) === "female" ? CALL_VOICE_FEMALE : CALL_VOICE_MALE;

export function pipelineVoices(opts: { femaleTelugu?: boolean } = {}): VoiceInfo[] {
  return [
    { id: SARVAM_DEFAULT_VOICE_ID, name: "Automatic (Plivo voices, same gender in every language)", languages: SARVAM_LANGUAGES },
    ...Object.entries(SETS).map(([id, s]) => ({ id, name: s.name, languages: SARVAM_LANGUAGES })),
    ...KOYAL.map(([id, name, gender, lang, language]) => ({ id: KOYAL_PREFIX + id, name: `${name} (${gender}, ${language})`, languages: [lang] })),
    ...(opts.femaleTelugu ? FEMALE_TELUGU.map(([id, name]) => ({ id, name: `${name} (female, Telugu)`, languages: ["te", "en"] })) : []),
  ];
}

/** The voices that can speak one language on this business's calls. */
export function languageVoiceOptions(lang: string, engine: VoiceEngine, femaleTelugu = false): LanguageVoice[] {
  if (engine === "sarvam") return SARVAM_BEST.filter((v) => v[3] === lang).map(([id, name, gender]) => ({ id, name, gender, vendor: "Sarvam" as const, best: true }));
  const koyal = KOYAL.filter((k) => k[3] === lang).map((k) => ({ id: KOYAL_PREFIX + k[0], name: k[1], gender: k[2], vendor: "Plivo" as const, best: false }));
  const te = lang === "te" && femaleTelugu ? FEMALE_TELUGU.map(([id, name]) => ({ id, name, gender: "female" as const, vendor: "Sarvam" as const, best: true })) : [];
  return [...koyal, ...te];
}
/** Keeps only the voices picked per language that can really speak it on this business's calls. */
export function allowedLanguageVoices(picks: Record<string, string> | undefined, languages: string[], engine: VoiceEngine, femaleTelugu = false): Record<string, string> {
  return Object.fromEntries(Object.entries(picks ?? {}).filter(([l, id]) => languages.includes(l) && languageVoiceOptions(l, engine, femaleTelugu).some((v) => v.id === id)));
}
/** The agent's main voice, which sets the gender for languages without a voice of their own, from its first language's pick. */
export function mainVoiceFor(picked: string, languages: string[]): string {
  if (picked.startsWith(KOYAL_PREFIX) || isFemaleTeluguVoice(picked)) return picked;
  return voiceGender(picked, languages) === "female" ? CALL_VOICE_FEMALE : CALL_VOICE_MALE;
}
