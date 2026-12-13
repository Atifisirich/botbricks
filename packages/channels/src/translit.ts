/**
 * Telugu and Hindi written in English letters, the way people type them on WhatsApp ("నేను అభిరామ్ ని అండి" -> "nenu abhiraam
 * ni andi"), so someone who cannot read the script can read what was said. Readable, not scholarly: long vowels are doubled,
 * other letters take their everyday spelling. Text in any other script is left as it is.
 */

interface Script { vowels: Record<string, string>; signs: Record<string, string>; consonants: Record<string, string>; virama: string; nasal: string[]; visarga: string; digits: string; nukta?: string }

const TELUGU: Script = {
  vowels: { "అ": "a", "ఆ": "aa", "ఇ": "i", "ఈ": "ee", "ఉ": "u", "ఊ": "oo", "ఋ": "ru", "ఎ": "e", "ఏ": "e", "ఐ": "ai", "ఒ": "o", "ఓ": "o", "ఔ": "au" },
  signs: { "ా": "aa", "ి": "i", "ీ": "ee", "ు": "u", "ూ": "oo", "ృ": "ru", "ె": "e", "ే": "e", "ై": "ai", "ొ": "o", "ో": "o", "ౌ": "au" },
  consonants: {
    "క": "k", "ఖ": "kh", "గ": "g", "ఘ": "gh", "ఙ": "n", "చ": "ch", "ఛ": "chh", "జ": "j", "ఝ": "jh", "ఞ": "n",
    "ట": "t", "ఠ": "th", "డ": "d", "ఢ": "dh", "ణ": "n", "త": "t", "థ": "th", "ద": "d", "ధ": "dh", "న": "n",
    "ప": "p", "ఫ": "f", "బ": "b", "భ": "bh", "మ": "m", "య": "y", "ర": "r", "ఱ": "r", "ల": "l", "ళ": "l", "వ": "v",
    "శ": "sh", "ష": "sh", "స": "s", "హ": "h",
  },
  virama: "్", nasal: ["ం", "ఁ"], visarga: "ః", digits: "౦౧౨౩౪౫౬౭౮౯",
};

const DEVANAGARI: Script = {
  vowels: { "अ": "a", "आ": "aa", "इ": "i", "ई": "ee", "उ": "u", "ऊ": "oo", "ऋ": "ri", "ए": "e", "ऐ": "ai", "ओ": "o", "औ": "au", "ऑ": "o" },
  signs: { "ा": "aa", "ि": "i", "ी": "ee", "ु": "u", "ू": "oo", "ृ": "ri", "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ॉ": "o" },
  consonants: {
    "क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "n", "च": "ch", "छ": "chh", "ज": "j", "झ": "jh", "ञ": "n",
    "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "ण": "n", "त": "t", "थ": "th", "द": "d", "ध": "dh", "न": "n",
    "प": "p", "फ": "ph", "ब": "b", "भ": "bh", "म": "m", "य": "y", "र": "r", "ल": "l", "व": "v",
    "श": "sh", "ष": "sh", "स": "s", "ह": "h", "क़": "q", "ख़": "kh", "ग़": "gh", "ज़": "z", "ड़": "r", "ढ़": "rh", "फ़": "f",
  },
  virama: "्", nasal: ["ं", "ँ"], visarga: "ः", digits: "०१२३४५६७८९", nukta: "़",
};

const NUKTA_FORMS: Record<string, string> = { "क": "q", "ख": "kh", "ग": "gh", "ज": "z", "ड": "r", "ढ": "rh", "फ": "f" };

function scriptOf(ch: string): Script | null {
  const c = ch.codePointAt(0) ?? 0;
  if (c >= 0x0c00 && c <= 0x0c7f) return TELUGU;
  if (c >= 0x0900 && c <= 0x097f) return DEVANAGARI;
  return null;
}

/** Whether the text has any Telugu or Hindi letters in it. */
export const hasIndicScript = (text: string) => /[ऀ-ॿఀ-౿]/.test(text);

export function toEnglishLetters(text: string): string {
  if (!hasIndicScript(text)) return text;
  const chars = [...text.normalize("NFC")];
  let out = "";
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!, s = scriptOf(ch);
    if (ch === "‌" || ch === "‍") continue;
    if (!s) { out += ch; continue; }
    if (s.vowels[ch]) { out += s.vowels[ch]; continue; }
    const d = s.digits.indexOf(ch);
    if (d >= 0) { out += String(d); continue; }
    if (s.nasal.includes(ch)) {
      // "ం" before a consonant sounds like n ("అండి" -> andi), at the end like m.
      const next = chars[i + 1];
      // Hindi "हैं", "में" end in n, not m.
      out += next && scriptOf(next) === s && s.consonants[next] && !["ప", "ఫ", "బ", "భ", "మ", "प", "फ", "ब", "भ", "म"].includes(next) ? "n" : s === DEVANAGARI ? "n" : "m";
      continue;
    }
    if (ch === s.visarga) { out += "h"; continue; }
    let cons = s.consonants[ch];
    if (cons !== undefined) {
      let j = i + 1;
      if (s.nukta && chars[j] === s.nukta) { cons = NUKTA_FORMS[ch] ?? cons; j++; }
      const next = chars[j];
      if (next === s.virama) { out += cons; i = j; continue; }
      if (next && s.signs[next]) { out += cons + s.signs[next]; i = j; continue; }
      // Hindi drops the "a" at the end of a word ("नमस्ते" keeps its e, "राम" is ram, not rama).
      const endOfWord = !next || !scriptOf(next);
      out += cons + (s === DEVANAGARI && endOfWord ? "" : "a");
      i = j - 1;
      continue;
    }
    // A vowel sign or mark on its own, or anything unknown: drop it rather than show a box.
  }
  return out;
}
