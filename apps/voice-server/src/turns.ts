/**
 * Small judgements about a conversation's rhythm, kept apart from the call engine so they can be tested alone.
 */

/** Words that cannot end a sentence: the person is still in the middle of saying something. */
const OPEN_ENDINGS = new Set([
  // English
  "and", "but", "or", "because", "cause", "if", "when", "which", "who", "where", "um", "uh", "umm", "uhh", "er", "hmm", "actually", "basically", "my", "his", "her", "their", "our", "your", "the", "a", "an", "is", "are", "was", "were", "in", "on", "at", "of", "for", "with", "from", "by", "about", "around", "has", "have", "had", "will", "would", "can", "could", "should", "currently", "think",
  // Hindi (Latin and Devanagari)
  "aur", "lekin", "par", "kyunki", "toh", "matlab", "mera", "meri", "mere", "main", "mein", "ka", "ki", "ke", "se", "ko", "wo", "woh", "jo", "ya", "और", "लेकिन", "पर", "क्योंकि", "तो", "मतलब", "मेरा", "मेरी", "मेरे", "में", "का", "की", "के", "से", "को", "वो", "जो", "या",
  // Telugu
  "మరియు", "కానీ", "అయితే", "నా", "నేను", "లో", "కి", "యొక్క", "అని", "ఎందుకంటే",
]);
const bareWord = (w: string) => w.toLowerCase().replace(/^[^\p{L}\p{M}]+|[^\p{L}\p{M}]+$/gu, "");

/**
 * The person has gone quiet but what they said is plainly unfinished ("my son is in...", "and", "um"). A longer wait
 * before answering lets them carry on instead of being talked over.
 */
export function looksUnfinished(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  // A full stop, question mark or danda is a finished thought; a comma, dash or trailing dots is not.
  if (/[.!?।॥]["')\]]?$/.test(t) && !/(\.\.\.|…)$/.test(t)) return false;
  if (/(,|;|:|-|–|—|\.\.\.|…)$/.test(t)) return true;
  const words = t.split(/\s+/);
  const last = bareWord(words[words.length - 1] ?? "");
  if (!last) return false;
  return OPEN_ENDINGS.has(last);
}

/** Said to show the person is listening, not to take a turn: none of these should stop the agent talking. */
const BACKCHANNEL = new Set([
  "hmm", "hm", "hmmm", "mm", "mmm", "mhm", "mmhm", "mmhmm", "uh", "um", "umm", "uhh", "uhm", "ah", "aah", "oh", "ohh", "ok", "okay", "o.k.", "okk", "achha", "accha", "acha", "hmmm.", "uhhuh", "huh", "right", "i see",
  "అవునా", "ఓహో", "ఆహా", "हम्म", "अच्छा", "अच्छा।", "ओके", "ठीक", "ओह",
  // "Go on" while she is talking: the person is listening, not taking the turn. "Yes" and "haan" are counted too: on the 10 Dec
  // calls they cut her off mid-sentence again and again. If one answered her question, she asks it again once she has finished.
  "yes", "yeah", "yep", "haan", "haa", "ha", "avunu", "avnu", "sare", "jao", "అవును", "సరే", "హా", "ఆ", "हाँ", "हां", "हा",
  "boliye", "bolie", "bolo", "ji", "cheppandi", "chepandi", "cheppu", "hello", "helo", "బోలియే", "చెప్పండి", "చెప్పు", "హలో", "बोलिए", "बोलो", "जी", "हेलो", "हैलो",
]);
/** At least this many real words over her voice before she stops: a word of background talk or TV is not the person taking over. */
export const INTERRUPT_WORDS = 2;
/** Words in a partial transcript that are not sounds of listening. */
export function realWords(text: string): number {
  return text.toLowerCase().replace(/[.,!?।…"']+/g, " ").split(/\s+/).filter((w) => /\p{L}/u.test(w) && !BACKCHANNEL.has(w)).length;
}

/** Nothing but a sound of listening (or nothing that could be made out). */
export function isBackchannel(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/-/g, "").replace(/[.,!?।…"']+/g, " ").replace(/\s+/g, " ").trim();
  if (!t) return true;
  if (BACKCHANNEL.has(t)) return true;
  const words = t.split(" ");
  return words.length <= 2 && words.every((w) => BACKCHANNEL.has(w));
}

/** About how many characters of speech a second of the agent's voice holds. */
export const CHARS_PER_SECOND = 14;

/**
 * The agent was cut off after `fraction` of what it was saying. Keep only that much, ending on a whole word, so what
 * the model reads back is what the person actually heard.
 */
export function cutSpoken(text: string, fraction: number): string {
  if (!(fraction < 0.98)) return text;
  const at = Math.max(0, Math.floor(text.length * Math.max(0, fraction)));
  let cut = text.slice(0, at);
  // Do not end half-way through a word.
  if (at < text.length && !/\s/.test(text[at]!)) cut = cut.replace(/\S+$/, "");
  cut = cut.replace(/[\s,;:-]+$/, "").trim();
  return cut ? `${cut}…` : "…";
}
