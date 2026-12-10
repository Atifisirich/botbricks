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
/** ElevenLabs voices ("eleven:<voice id>"), spoken by Eleven v4 Turbo. One voice speaks every language. */
export const ELEVEN_PREFIX = "eleven:";
/** Indian-accent ElevenLabs voices made for customer calls (ElevenLabs voice library, Dec 2026). */
const ELEVEN: [id: string, name: string, gender: "female" | "male"][] = [
  ["ZUrEGyu8GFMwnHbvLhv2", "Monika", "female"],
  ["90ipbRoKi4CpHXvKVtl0", "Anika", "female"],
  ["H8bdWZHK2OgZwTN7ponr", "Saavi", "female"],
  ["MwUMLXurEzSN7bIfIdXF", "Tripti", "female"],
  ["pzxut4zZz4GImZNlqQ3H", "Raju", "male"],
  ["2iAXJEMO2o0PqUHzvZwQ", "Ranbir", "male"],
  ["sXXU5CoXEMsIqocfPUh2", "Yash", "male"],
];
export const isElevenVoice = (voiceId: string | undefined): boolean => !!voiceId?.startsWith(ELEVEN_PREFIX);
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

/**
 * Every Sarvam bulbul:v4-flash voice (from docs.sarvam.ai's voices page, 8 Dec 2026). Each id is name_language_style and
 * speaks that one language; "enhi" voices are for mixed Hindi and English. Sarvam does not publish genders, so they
 * are read from the names.
 */
const CATALOGUE: Record<string, string> = {
  hi: "aarti:customer aayan:conversational aditya:conversational,sales advait:character amit:conversational anand:documentary,news aparna:customer,kyc aryaman:ads ashok:character,news ashutosh:conversational chaitra:customer chhavi:kids chirag:social girish:devotional ishita:ads,edtech,banking,ads_informal,devotional,numbers,social kabir:conversational kavya:conversational kunal:kids mahesh:documentary mani:devotional,conversational manan:conversational mohit:conversational mukul:ads,suspense nachiket:devotional priya:recovery rahul:conversational ratan:latenight,customer_expressive,documentary,devotional,recovery,social,sports,latenight_warm rehan:social ritu:customer_utility,kids,conversation,customer,edtech,ads_formal,banking,ads_informal,insurance,edtech_bot,medical,sales,reels,social,customer_warm,social_lively roopa:companion,narration,recovery,market,conversational sanchita:assistant,edtech,banking,feedback,ads_formal,ads_informal,interview,romantic,market,social,kyc sarika:conversation shalini:companion,social shilpa:narration shreya:conversational,news shruti:edtech shubh:customer,ecomm,stories_mixed,devotional,ads,recovery,stories_dramatic simran:assistant,narration,automobile,conversation,news_breaking,social_energetic,social_excited,latenight,news,recovery,sales suchitra:ecomm suhani:social suman:companion sumit:conversational sunny:ads,reels tanya:narration tarun:conversational,sales vaibhav:social vandana:ecomm vipul:social",
  en: "aditi:stories amelia:conversational aparna:companion,edtech ashwin:sports,sports_energetic chandrika:stories dev:recovery,conversational deven:conversation girish:documentary,devotional ishita:customer,medical,numbers,social,stories kalpit:edtech nachiket:ads neha:customer,latenight nupur:kids ojas:social payal:edtech ritu:edtech,latenight,medical,reels rohan:recovery roopa:conversational rustom:suspense sanchita:companion,insurance,recovery,market,social sarang:narration shabana:edtech shalini:companion,customer shubh:narration,numbers,ads,recovery,audiobook,narration_gentle,sports simran:narration,automobile,conversation,customer,edtech,edtech_bot,sales,recovery,ads,therapist sophia:conversational sunny:social varun:ads,suspense zarina:conversation",
  enhi: "ishita:companion,customer,customer_expressive sanchita:companion shalini:companion,customer shubh:companion,ads,banking simran:companion,customer,banking_expressive sunny:customer",
  mr: "ishita:conversational mrunal:narration neha:narration nilesh:conversation ritu:insurance,narration rupali:stories soham:narration mukul:stories",
  kn: "chaitra:conversation,narration chetan:conversation suchitra:narration",
  pa: "anand:conversation,customer harpreet:narration jaspal:banking",
  ta: "aravind:ads,suspense gokul:narration vijay:narration",
  te: "kavitha:conversation,narration pooja:conversation tarun:narration",
  gu: "bhavik:conversation pooja:conversational,customer",
  bn: "arnab:conversation roopa:conversational bimal:suspense",
};
const FEMALE_NAMES = new Set("aarti aditi amelia aparna chaitra chandrika chhavi harpreet ishita kavitha kavya mrunal neha nupur payal pooja priya ritu roopa rupali sanchita sarika shabana shalini shilpa shreya shruti simran sophia suchitra suhani suman tanya vandana zarina".split(" "));

/** Style names a business reads. The styles that suit a phone call come first, so they are picked first. */
const STYLES: Record<string, string> = {
  conversation: "Conversation", conversational: "Conversation", customer: "Customer care", customer_warm: "Customer care, warm",
  customer_expressive: "Customer care, expressive", customer_utility: "Customer care, utility bills", edtech: "Education",
  edtech_bot: "Education, assistant", assistant: "Assistant", sales: "Sales", companion: "Companion", interview: "Interview",
  feedback: "Feedback", banking: "Banking", banking_expressive: "Banking, expressive", insurance: "Insurance", medical: "Medical",
  kyc: "KYC checks", recovery: "Payment reminders", ecomm: "Online shopping", automobile: "Automobile", market: "Market",
  numbers: "Reading numbers", narration: "Narration", narration_gentle: "Narration, gentle", stories: "Storytelling",
  stories_dramatic: "Storytelling, dramatic", stories_mixed: "Storytelling, mixed", audiobook: "Audiobook", documentary: "Documentary",
  news: "News", news_breaking: "Breaking news", ads: "Advertisement", ads_formal: "Advertisement, formal",
  ads_informal: "Advertisement, casual", social: "Social media", social_lively: "Social media, lively",
  social_energetic: "Social media, energetic", social_excited: "Social media, excited", reels: "Reels", sports: "Sports",
  sports_energetic: "Sports, energetic", kids: "For children", devotional: "Devotional", therapist: "Therapist",
  latenight: "Late night", latenight_warm: "Late night, warm", romantic: "Romantic", character: "Character", suspense: "Suspense",
};
const STYLE_ORDER = Object.keys(STYLES);

const SARVAM_VOICES: { id: string; name: string; gender: "female" | "male"; lang: string; style: string }[] = Object.entries(CATALOGUE).flatMap(([tag, list]) =>
  list.split(" ").flatMap((entry) => {
    const [speaker, styles] = entry.split(":") as [string, string];
    return styles.split(",").sort((a, b) => STYLE_ORDER.indexOf(a) - STYLE_ORDER.indexOf(b)).map((style) => ({
      id: `${speaker}_${tag}_${style}`,
      name: speaker[0]!.toUpperCase() + speaker.slice(1) + (tag === "enhi" ? " (Hindi + English mix)" : ""),
      gender: FEMALE_NAMES.has(speaker) ? ("female" as const) : ("male" as const),
      lang: tag === "enhi" ? "hi" : tag,
      style: STYLES[style]!,
    }));
  }));

/**
 * bulbul:v3 is not made for live calls (slower), so it is never used. An all-language "multi:" voice chosen earlier
 * speaks with a bulbul:v4-flash voice instead: the same speaker where v4-flash has them in that language, otherwise
 * a call voice of the same gender.
 */
const FLASH_DEFAULT: Record<"female" | "male", Record<string, string>> = {
  female: { en: "simran_en_conversation", hi: "simran_hi_conversation", te: "kavitha_te_conversation" },
  male: { en: "dev_en_conversational", hi: "rahul_hi_conversational", te: "tarun_te_narration" },
};
export function flashVoiceFor(voiceId: string, lang: string): string {
  const name = voiceId.startsWith(MULTI_PREFIX) ? voiceId.slice(MULTI_PREFIX.length) : voiceId;
  const gender = voiceGender(voiceId, []);
  const inLang = SARVAM_VOICES.filter((v) => v.lang === lang);
  return inLang.find((v) => v.id.startsWith(`${name}_`))?.id ?? FLASH_DEFAULT[gender][lang]
    // No v4-flash voice in that language: "" lets the model use its own default voice.
    ?? inLang.find((v) => v.gender === gender)?.id ?? inLang[0]?.id ?? "";
}

/** What a business sees when choosing: a name, a gender and a speaking style, never who supplies the voice. */
export interface LanguageVoice { id: string; name: string; gender: "female" | "male"; style?: string }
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
  const eleven = ELEVEN.find(([id]) => ELEVEN_PREFIX + id === chosen);
  if (eleven) return eleven[2];
  const sarvam = SARVAM_VOICES.find((v) => v.id === chosen);
  if (sarvam) return sarvam.gender;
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
  if (isElevenVoice(chosen)) return chosen!;
  if (chosen?.startsWith(MULTI_PREFIX)) return flashVoiceFor(chosen, lang);
  const set = chosen ? SETS[chosen] : undefined;
  if (set) return set.voices[lang] ?? flashVoiceFor(set.gender === "female" ? MULTI_FEMALE : MULTI_MALE, lang);
  const gender = voiceGender(chosen, languages);
  const own = KOYAL.find((v) => KOYAL_PREFIX + v[0] === chosen);
  if (own && own[3] === lang) return chosen!;
  if (lang === "te" && isFemaleTeluguVoice(chosen)) return chosen!;
  const k = KOYAL.find((v) => v[3] === lang && v[2] === gender);
  if (k) return KOYAL_PREFIX + k[0];
  if (lang === "te" && gender === "female") return FEMALE_TELUGU_DEFAULT;
  return flashVoiceFor(gender === "female" ? MULTI_FEMALE : MULTI_MALE, lang);
}

/** The all-language voice of the same gender: what speaks when Plivo cannot. */
export const backupVoiceFor = (voiceId: string): string => (voiceGender(voiceId, []) === "male" ? MULTI_MALE : MULTI_FEMALE);

/** Name of a voice, for showing which voice speaks which language. */
export function voiceLabel(voiceId: string): { name: string } {
  const k = KOYAL.find((v) => KOYAL_PREFIX + v[0] === voiceId);
  if (k) return { name: k[1] };
  const e = ELEVEN.find(([id]) => ELEVEN_PREFIX + id === voiceId);
  if (e) return { name: e[1] };
  const female = FEMALE_TELUGU.find(([id]) => id === voiceId);
  const name = female ? female[1].split(",")[0]! : voiceId.startsWith(MULTI_PREFIX) ? title(voiceId.slice(MULTI_PREFIX.length)) : /^[a-z]+_[a-z]{2,4}_/.test(voiceId) ? title(voiceId.split("_")[0]!) : voiceId;
  return { name };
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

/**
 * On the Plivo engine a Sarvam choice made earlier (a set or an all-language voice) gives way to Plivo's voice of the
 * same gender, so switching a business to Plivo really switches its calls.
 */
export const plivoEngineVoice = (voiceId: string | undefined, languages: string[]): string | undefined =>
  voiceId && (SETS[voiceId] || voiceId.startsWith(MULTI_PREFIX))
    ? KOYAL_PREFIX + KOYAL.find((v) => v[3] === "en" && v[2] === voiceGender(voiceId, languages))![0]
    : voiceId;

export function pipelineVoices(opts: { femaleTelugu?: boolean } = {}): VoiceInfo[] {
  return [
    { id: SARVAM_DEFAULT_VOICE_ID, name: "Automatic (same gender in every language)", languages: SARVAM_LANGUAGES },
    ...Object.entries(SETS).map(([id, s]) => ({ id, name: s.name, languages: SARVAM_LANGUAGES })),
    ...KOYAL.map(([id, name, gender, lang, language]) => ({ id: KOYAL_PREFIX + id, name: `${name} (${gender}, ${language})`, languages: [lang] })),
    ...(opts.femaleTelugu ? FEMALE_TELUGU.map(([id, name]) => ({ id, name: `${name} (female, Telugu)`, languages: ["te", "en"] })) : []),
  ];
}

/** The one language a Plivo (Koyal) voice is made for ("en", "hi", "te"), or undefined for any other voice. */
export function koyalLanguage(voiceId: string): string | undefined {
  return KOYAL.find((k) => KOYAL_PREFIX + k[0] === voiceId)?.[3];
}
/**
 * Plivo has no female Telugu voice. Its Indian-English voices read Telugu text aloud (heard on a test call, 9 Dec 2026),
 * though Plivo does not offer it: they are sent the text in their own language. Its Hindi voices are offered the same way,
 * for Telugu and for English, so one voice (Meera, say) can speak a whole call. Marked as such: listen first.
 */
const READS_OTHERS: Record<string, string[]> = { te: ["en", "hi"], en: ["hi"] };
const LANGUAGE_NAME: Record<string, string> = { en: "English", hi: "Hindi", te: "Telugu" };

/**
 * The voices that can speak one language on this business's calls, from all three companies: the agent chooses which
 * company speaks (Sarvam, Plivo or ElevenLabs). On the Plivo engine a female Telugu voice still needs the platform
 * admin's permission; on Sarvam it does not.
 */
export function languageVoiceOptions(lang: string, engine: VoiceEngine, femaleTelugu = false): LanguageVoice[] {
  const femaleTeOk = engine === "sarvam" || femaleTelugu;
  const ok = (gender: "female" | "male") => lang !== "te" || gender === "male" || femaleTeOk;
  const sarvam = SARVAM_VOICES.filter((v) => v.lang === lang && ok(v.gender)).map(({ id, name, gender, style }) => ({ id, name, gender, style }));
  const koyal: LanguageVoice[] = KOYAL.filter((k) => k[3] === lang).map((k) => ({ id: KOYAL_PREFIX + k[0], name: k[1], gender: k[2] }));
  koyal.push(...KOYAL.filter((k) => (READS_OTHERS[lang] ?? []).includes(k[3]) && ok(k[2]))
    .map((k) => ({ id: KOYAL_PREFIX + k[0], name: `${k[1]} (${LANGUAGE_NAME[k[3]]} voice)`, gender: k[2], style: `Reads ${LANGUAGE_NAME[lang]} text` })));
  const premium = ELEVEN.filter(([, , g]) => ok(g))
    .map(([id, name, gender]) => ({ id: ELEVEN_PREFIX + id, name: `${name} (premium)`, gender, style: "Premium voice, costs more" }));
  return engine === "sarvam" ? [...sarvam, ...koyal, ...premium] : [...koyal, ...sarvam, ...premium];
}
/** Keeps only the voices picked per language that can really speak it on this business's calls. */
export function allowedLanguageVoices(picks: Record<string, string> | undefined, languages: string[], engine: VoiceEngine, femaleTelugu = false): Record<string, string> {
  return Object.fromEntries(Object.entries(picks ?? {}).filter(([l, id]) => languages.includes(l) && languageVoiceOptions(l, engine, femaleTelugu).some((v) => v.id === id)));
}
/** The agent's main voice, which sets the gender for languages without a voice of their own, from its first language's pick. */
export function mainVoiceFor(picked: string, languages: string[]): string {
  if (picked.startsWith(KOYAL_PREFIX) || isFemaleTeluguVoice(picked) || isElevenVoice(picked)) return picked;
  return voiceGender(picked, languages) === "female" ? CALL_VOICE_FEMALE : CALL_VOICE_MALE;
}
