/**
 * Which language to speak next, for agents with more than one. The opening is always in the agent's first language;
 * after that the call follows the person, but only among the languages ticked for the agent.
 */
import { LANG_NAME } from "./prompt";

/** Fewer words than this ("ok", "haan ji") says little about which language someone prefers. */
const MIN_WORDS = 3;
const NATIVE: Record<string, string> = { hi: "हिंदी|हिन्दी", te: "తెలుగు", ta: "தமிழ்", kn: "ಕನ್ನಡ", en: "अंग्रेजी|अंग्रेज़ी|इंग्लिश|ఇంగ్లీష్" };

/** "Speak in Telugu", "Hindi please", "हिंदी में बोलिए". */
export function requestedLanguage(text: string): string | undefined {
  for (const code of ["en", "hi", "te", "kn", "ta"]) {
    const n = LANG_NAME[code]!;
    if (new RegExp(`\\b(speak|talk|say|tell|continue)\\b.{0,20}\\b${n}\\b|\\b${n}\\b.{0,10}\\b(please|me|mein|lo|only|bolo|boliye|matladandi)\\b`, "i").test(text)) return code;
    if (NATIVE[code] && new RegExp(`(${NATIVE[code]})\\s*(में|मे|లో|please)`).test(text)) return code;
  }
  return undefined;
}

/** The new language, or undefined to stay as we are. `detected` is the recogniser's code, e.g. "te-IN". */
export function nextLanguage(allowed: string[], text: string, detected: string | undefined): string | undefined {
  const asked = requestedLanguage(text);
  const code = asked ?? (text.trim().split(/\s+/).length >= MIN_WORDS ? detected?.slice(0, 2).toLowerCase() : undefined);
  return code && allowed.includes(code) ? code : undefined;
}

/** A contact-list column called "language" ("Telugu" or "te") picks the language used after the opening line. */
export function preferredLanguage(allowed: string[], value: string | undefined): string | undefined {
  const v = value?.trim().toLowerCase();
  return v ? allowed.find((c) => c === v || LANG_NAME[c]?.toLowerCase() === v) : undefined;
}
