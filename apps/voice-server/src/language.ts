/**
 * Which language to speak next, for agents with more than one. The opening is always in the agent's first language;
 * after that the call follows the person, but only among the languages ticked for the agent.
 */
import { LANG_NAME } from "./prompt";

/** Fewer words than this ("ok", "haan ji") says little about which language someone prefers. */
const MIN_WORDS = 3;
/** After a "which of these?" question, only a real sentence counts as a change of language. */
const PICK_WORDS = 6;
const NATIVE: Record<string, string> = { hi: "हिंदी|हिन्दी", te: "తెలుగు", ta: "தமிழ்", kn: "ಕನ್ನಡ", en: "अंग्रेजी|अंग्रेज़ी|इंग्लिश|ఇంగ్లీష్" };

/** "Speak in Telugu", "Hindi please", "हिंदी में बोलिए", and with the ending joined on: "Telugulo", "Hindimein", "Telugu-లో". */
export function requestedLanguage(text: string): string | undefined {
  for (const code of ["en", "hi", "te", "kn", "ta"]) {
    const n = LANG_NAME[code]!;
    if (new RegExp(`\\b(speak|talk|say|tell|continue|explain|baat|bolo|boliye|bataiye|batao)\\b.{0,20}\\b${n}\\b|\\b${n}\\b.{0,10}\\b(please|me|mein|mai|lo|loo|only|bolo|boliye|bataiye|batao|baat|matladandi|matladu|cheppandi|chepandi)\\b`, "i").test(text)) return code;
    if (new RegExp(`\\b${n}\\s*-?\\s*(lo|loo|mein|me|mai)\\b`, "i").test(text) || new RegExp(`\\b${n}\\s*-?\\s*(లో|में|मे)`, "i").test(text)) return code;
    if (NATIVE[code] && new RegExp(`(${NATIVE[code]})\\s*(में|मे|లో|please)`).test(text)) return code;
  }
  return undefined;
}

/** Everyday Hindi and Telugu words, as they come out when the recogniser writes them in English letters. */
const ROMAN: Record<string, RegExp> = {
  hi: /\b(hai|hain|kya|kyun|kyon|nahi|nahin|haan|bataiye|batao|boliye|bolo|samajh|samjha|samjhi|aap|aapka|kar|karo|raha|rahe|rahi|mein|mera|meri|mere|accha|achha|acha|theek|thik|bilkul|chahiye|kitna|kaise|kaun|kab|matlab|lekin|abhi)\b/gi,
  te: /\b(andi|unnaru|unnaaru|unnadu|undi|ledu|ledhu|avunu|avnu|sare|cheppandi|chepandi|matladandi|pampeyandi|pampandi|emi|enti|ela|naaku|naku|meeru|mee|nenu|telidu|kaadu|kavali|vaddu|ippudu|ekkada|enduku|baagundi)\b/gi,
};
/** Hindi or Telugu written in English letters: the language and how many of its everyday words the text has. */
export function romanIndic(text: string): { lang: string; words: number } | undefined {
  let best: { lang: string; words: number } | undefined;
  for (const [lang, re] of Object.entries(ROMAN)) {
    const words = text.match(re)?.length ?? 0;
    if (words && (!best || words > best.words)) best = { lang, words };
  }
  return best;
}

/** The new language, or undefined to stay as we are. `detected` is the recogniser's code, e.g. "te-IN". */
export function nextLanguage(allowed: string[], text: string, detected: string | undefined, known: string[] = [], asked?: string): string | undefined {
  const requested = requestedLanguage(text);
  // The agent's own words (a campus like "Manneguda", the school's name) say nothing about the language: the recogniser takes a
  // Telugu-sounding name inside an English sentence for Telugu. Judge the rest of the sentence only.
  let rest = text;
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const k of known.filter((x) => x && x.length > 2).sort((a, b) => b.length - a.length)) rest = rest.replace(new RegExp(esc(k), "gi"), " ");
  const words = rest.trim().split(/\s+/).filter((w) => /\p{L}/u.test(w));
  // Romanised speech needs a longer sentence: "I will take Manneguda" is not Telugu.
  const latin = !/[^\u0000-ɏ\s]/.test(rest);
  // English letters with one of our own words in them: far more likely an English sentence with a name than a change of language.
  const named = rest !== text;
  // Right after the agent offered a choice of names (campuses), a short reply is the person saying one of them, in any accent.
  const picking = !!asked && known.filter((k) => k.length > 2 && asked.toLowerCase().includes(k.toLowerCase())).length >= 2;
  let code = requested ?? (!(latin && named) && words.length >= (picking ? PICK_WORDS : latin ? MIN_WORDS + 1 : MIN_WORDS) ? detected?.slice(0, 2).toLowerCase() : undefined);
  // "Kya hai Madam, bataiye?" is Hindi, not English: the recogniser calls Hindi or Telugu in English letters English.
  // One everyday word is enough not to switch to English; two or more mean the person is speaking that language.
  if (!requested && code === "en" && latin) {
    const indic = romanIndic(rest);
    if (indic) code = indic.words >= 2 ? indic.lang : undefined;
  }
  return code && allowed.includes(code) ? code : undefined;
}

/** A contact-list column called "language" ("Telugu" or "te") picks the language used after the opening line. */
export function preferredLanguage(allowed: string[], value: string | undefined): string | undefined {
  const v = value?.trim().toLowerCase();
  return v ? allowed.find((c) => c === v || LANG_NAME[c]?.toLowerCase() === v) : undefined;
}
