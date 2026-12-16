/**
 * Which language to speak next, for agents with more than one. The opening is always in the agent's first language;
 * after that the call follows the person, but only among the languages ticked for the agent.
 */
import { LANG_NAME } from "./prompt";

/** Fewer words than this ("ok", "haan ji") says little about which language someone prefers. */
const MIN_WORDS = 3;
/** A reply in Hindi or Telugu letters this long is a reply in that language. */
const SHORT_WORDS = 2;
/** After the person chose Hindi or Telugu, plain English this long means they have moved to English. */
const ENGLISH_WORDS = 6;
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
  te: /\b(andi|unnaru|unnaaru|unnadu|undi|ledu|ledhu|avunu|avnu|sare|cheppandi|chepandi|matladandi|pampeyandi|pampandi|emi|enti|ela|naaku|naku|meeru|mee|nenu|telidu|kaadu|kavali|vaddu|ippudu|ekkada|enduku|baagundi|cheyandi|cheyyandi|chestanu|chesthanu|vastanu|vasthanu|repu|ardham|telusu|pillalu|abbayi|ammayi|chaduvutunnadu|chaduvutundi|vaallu|vallu|peru|kaani|ante|cheptunnav|cheptunnaru|avvaledu|artham|ade|ide|adi|idi|anni|kuda|kooda|cheppu|pampiyandi|pampinchandi|okkate|chalu|adigi|adugutanu|adugutha|cheptanu|cheptanandi|chepthanu|chepthanandi|chepta|cheptha|chesi|valla|lerandi|levandi|leda|memu|emo|choostaanu|chustanu|vadileseyandi|vadhileyandi|cheyoddu|entha)\b/gi,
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

/** The text without the agent's own words (campus names, the school's name), which say nothing about the language. */
function withoutKnown(text: string, known: string[]): string {
  let rest = text;
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const k of known.filter((x) => x && x.length > 2).sort((a, b) => b.length - a.length)) rest = rest.replace(new RegExp(esc(k), "gi"), " ");
  return rest;
}
const wordsOf = (t: string) => t.trim().split(/\s+/).filter((w) => /\p{L}/u.test(w));
const isLatin = (t: string) => !/[^\u0000-\u024f\s]/.test(t);

/**
 * Words only real English uses in passing. The recogniser often writes Telugu in English letters and calls it English
 * ("Adigi cheptanandi valla daddy-ni" moved a call to English), so its label alone is not believed. Words Indians drop into
 * their own language (call, send, school, daddy) and ones that are also Hindi or Telugu words (me, to, do) are not here.
 */
const ENGLISH_GRAMMAR = /\b(i|i'm|i'll|am|is|are|was|were|you|your|my|we|our|they|their|his|it|this|that|the|what|who|why|how|when|where|which|will|can|could|would|should|have|has|don't|can't|not|with|about|of|and|there|please)\b/i;
const INDIC_LETTERS = /[\u0900-\u0d7f]/;
/** The new language, or undefined to stay as we are. `detected` is the recogniser's code, e.g. "te-IN". */
export function nextLanguage(allowed: string[], text: string, detected: string | undefined, known: string[] = [], asked?: string): string | undefined {
  const requested = requestedLanguage(text);
  if (requested) return allowed.includes(requested) ? requested : undefined;
  // The agent's own words (a campus like "Manneguda", the school's name) say nothing about the language: the recogniser takes a
  // Telugu-sounding name inside an English sentence for Telugu. Judge the rest of the sentence only.
  const rest = withoutKnown(text, known);
  const words = wordsOf(rest);
  const latin = isLatin(rest);
  // English letters with one of our own words in them: far more likely an English sentence with a name than a change of language.
  const named = rest !== text;
  // Right after the agent offered a choice of names (campuses), a short reply is the person saying one of them, in any accent.
  const picking = !!asked && known.filter((k) => k.length > 2 && asked.toLowerCase().includes(k.toLowerCase())).length >= 2;
  // "Haan boliye", "Avunu cheppandi": two everyday Hindi or Telugu words are enough, however short the reply.
  // The recogniser writes these in English letters and calls them English. One such word alone ("haan") says nothing.
  if (latin && !picking) {
    const indic = romanIndic(rest);
    if (indic && indic.words >= 2) return allowed.includes(indic.lang) ? indic.lang : undefined;
    if (indic && detected?.slice(0, 2).toLowerCase() === "en") return undefined;
  }
  // Hindi or Telugu letters: two words are a reply in that language ("ఆ అవును", "हाँ बोलिए"). English letters need a real sentence.
  const need = picking ? PICK_WORDS : latin ? MIN_WORDS + 1 : SHORT_WORDS;
  const code = !(latin && named) && words.length >= need ? detected?.slice(0, 2).toLowerCase() : undefined;
  if (code === "en" && (INDIC_LETTERS.test(rest) || !ENGLISH_GRAMMAR.test(rest))) return undefined;
  return code && allowed.includes(code) ? code : undefined;
}

/**
 * Once the person has asked for a language, a mixed reply ("third class", "okay send cheyandi") keeps it. Only a clear change
 * moves the call: a reply in another Indian language, or a long reply in plain English with no Hindi or Telugu in it.
 */
export function leavesChosen(next: string | undefined, current: string, text: string, known: string[] = []): boolean {
  if (!next || next === current) return false;
  if (requestedLanguage(text) === next) return true;
  if (next !== "en") return true;
  const rest = withoutKnown(text, known);
  return isLatin(rest) && !romanIndic(rest) && wordsOf(rest).length >= ENGLISH_WORDS;
}

const SCRIPTS: [string, RegExp][] = [["te", /[ఀ-౿]/], ["hi", /[ऀ-ॿ]/], ["ta", /[஀-௿]/], ["kn", /[ಀ-೿]/]];
/**
 * The language a sentence is written in, so it is spoken in that language whatever the call was in: on 16 Dec the call had
 * moved to English, the model still wrote Telugu, and the voice read "మన్నెగూడ" as English ("Manne good"). Indian letters
 * decide; a sentence in English letters only is English when the agent speaks English, otherwise the call's language.
 */
export function scriptLanguage(text: string, allowed: string[], current: string): string {
  for (const [code, re] of SCRIPTS) if (re.test(text)) return allowed.includes(code) ? code : current;
  return /\p{L}/u.test(text) && isLatin(text) && allowed.includes("en") ? "en" : current;
}

/** A contact-list column called "language" ("Telugu" or "te") picks the language used after the opening line. */
export function preferredLanguage(allowed: string[], value: string | undefined): string | undefined {
  const v = value?.trim().toLowerCase();
  return v ? allowed.find((c) => c === v || LANG_NAME[c]?.toLowerCase() === v) : undefined;
}

/**
 * Spoken Telugu, made certain where the model keeps writing the bookish form whatever it is told:
 * "Manneguda ఆ లేక Tukkuguda ఆ?" becomes "Manneguda ఆ, లేకపోతే Tukkuguda ఆ?" (any "లేక" becomes "లేకపోతే"), and an English opener
 * before Telugu ("Noted అండి", "Perfect.") becomes "సరే". Only lines with Telugu letters are touched.
 */
export function spokenTelugu(text: string): string {
  if (!/[\u0C00-\u0C7F]/.test(text)) return text;
  let t = text.replace(/ఆ\s+లేక\s+/g, "ఆ, లేకపోతే ").replace(/(^|[\s,])లేక(?=\s)/g, "$1లేకపోతే");
  // "Okay, got it.", "Noted అండి", "Perfect." at the start become "సరే" / "సరే అండి", keeping the punctuation that followed.
  const m = t.match(/^((?:(?:Noted|Perfect|Great|Lovely|Got it|Okay|Ok|Super|Sure)\b[.!,]?\s*)+)(అండి)?/i);
  if (m) {
    const mark = /([.!,])\s*$/.exec(m[1]!)?.[1] ?? "";
    const rest = t.slice(m[0].length).trimStart();
    t = (m[2] ? "సరే అండి" : "సరే") + mark + (rest && !/^[.!,?]/.test(rest) ? " " : "") + rest;
  }
  return t;
}

/**
 * A first reply of one word still says which language the person speaks: "Boliye", "Cheppandi", "Evaru?". Only used near the
 * start of a call; later, one word is not enough (see nextLanguage).
 */
const GREETING_WORDS: Record<string, RegExp> = {
  hi: /^(haan\s*ji[,\s]*)?(ji\s+)*(boliye|bolie|bolo|bataiye|batao|kaun|kaun\s+bol\s+raha|kaun\s+hai|kya\s+hai|haan\s+ji|ji\s+haan|बोलिए|बोलो|बताइए|कौन|हाँ\s*जी|जी\s*हाँ)(\s+(ji|madam|sir|ma'am|जी))*$/i,
  te: /^(haa|ha|aa|హా|ఆ)?[,\s]*(cheppandi|chepandi|cheppu|cheppamma|evaru|evarandi|evaramma|enti|emiti|చెప్పండి|చెప్పు|ఎవరు|ఎవరండి|ఏంటి)(\s+(andi|madam|sir|ma'am|అండి))*$/i,
};
export function greetingLanguage(allowed: string[], text: string): string | undefined {
  const t = text.trim().replace(/[.,!?।…"']+/g, " ").replace(/\s+/g, " ").trim();
  for (const [lang, re] of Object.entries(GREETING_WORDS)) if (re.test(t) && allowed.includes(lang)) return lang;
  return undefined;
}

/** Words that only mean "go ahead, I'm listening": greetings and "tell me". */
const GO_AHEAD_WORDS = new Set(["namaskaram", "namaskaaram", "namaste", "namaskar", "hello", "helo", "hi", "haa", "ha", "aa", "ji", "cheppandi", "chepandi", "cheppu", "cheppamma",
  "boliye", "bolie", "bolo", "bataiye", "batao", "tell", "me", "go", "ahead", "madam", "sir", "maam", "ma'am", "andi", "please",
  "నమస్కారం", "హలో", "హా", "ఆ", "చెప్పండి", "చెప్పు", "అండి", "नमस्ते", "नमस्कार", "हेलो", "हैलो", "जी", "बोलिए", "बोलो", "बताइए"]);
const GO_AHEAD_CORE = /cheppandi|chepandi|cheppu|boliye|bolie|bolo|bataiye|batao|tell me|go ahead|namask|namaste|hello|helo|చెప్పండి|చెప్పు|నమస్కారం|హలో|बोलिए|बोलो|बताइए|नमस्|हेलो|हैलो/i;
/** "Cheppandi", "Namaskaram, cheppandi", "Boliye ji", "Hello": the person is only letting her go on. ("Yes" alone is an answer.) */
export function isGoAhead(text: string): boolean {
  const words = text.toLowerCase().replace(/[.,!?।…"]+/g, " ").split(/\s+/).filter(Boolean);
  return words.length > 0 && words.length <= 5 && GO_AHEAD_CORE.test(text) && words.every((w) => GO_AHEAD_WORDS.has(w));
}
/** The acknowledgement a reply opens with ("సరే అండి,", "Okay.", "Ji,"), dropped when there was nothing to acknowledge. */
export function dropAcknowledgement(text: string): string {
  return text.replace(/^(?:సరే|అలాగే|ఓకే|అవునా|అర్థమైంది|అర్థం అయింది|arthamaindi|artham aindi|avuna|sare|alage|okay|ok|sure|got it|understood|noted|ji|जी|ठीक है|अच्छा|समझ गया|samajh gaya)(?:\s*(?:అండి|andi|जी|ji))?\s*[,.!।]?\s*/i, "").replace(/^[,.!]\s*/, "");
}
