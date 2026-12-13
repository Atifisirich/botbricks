/**
 * What each call result means, and the proof it needs. The voice server (end of call) and the website (reading a call again)
 * both use this, so a result is judged the same way wherever it is decided.
 */
import type { FieldSpec, ResultCond, ResultLogic, ResultRule, Turn } from "./types";
import { toEnglishLetters } from "./translit";

/** Given when no result is clearly proven. A person checks these. */
export const UNCLEAR = "Unclear";

const CALLBACK = /call.?back|follow.?up later|call later|reschedul/i;
const STOP = /do.?not.?(call|contact)|opt(ed)?.?out/i;
const SAYS_NO = /not.?interested|no eligible|not eligible|wrong number|declin|refus/i;

export const isCallbackResult = (name: string) => CALLBACK.test(name);

/** A sensible rule from the result's name, used until the business writes its own. */
export function defaultRule(name: string): ResultRule {
  const rule = (group: ResultRule["group"], when: string, notWhen = "", proof = true): ResultRule => ({ group, when, notWhen, proof });
  if (STOP.test(name)) return rule("closed", "The person asks not to be called again.", "They are only busy or not interested this time.", false);
  if (CALLBACK.test(name)) return rule("act", "The person asks to be called again, or says they will talk later.",
    "The call only dropped, the words were unclear, or they never asked to talk later.");
  if (/\balready\b/i.test(name)) return rule("closed", "The person says it is already done.", "They say they will do it later.");
  if (/wrong number/i.test(name)) return rule("closed", "The person says this is the wrong number or they are not who we asked for.", "The right person is only away.");
  if (SAYS_NO.test(name)) return rule("closed", "The person clearly says no, or that this does not apply to them.", "They are busy, unsure or only asking questions.");
  if (/person|human|counsell|manager|staff/i.test(name)) return rule("act", "The person asks to speak to a human or a staff member.", "They only ask a question the agent can answer.");
  if (/interest|send|link|confirm|book|agree|promis|rsvp|attend|register|visit|\byes\b/i.test(name)) return rule("act", "The person clearly agrees or says yes to what was offered.",
    "They only listened, said hello, or asked a question.");
  return rule("act", `The person's own words clearly show "${name}".`);
}

export const ruleFor = (name: string, rules?: Record<string, ResultRule>): ResultRule => rules?.[name] ?? defaultRule(name);

/** The rules as lines for a model prompt. */
export const rulesPrompt = (outcomes: string[], rules?: Record<string, ResultRule>) => outcomes.map(o => {
  const r = ruleFor(o, rules);
  return `- "${o}": choose only when ${r.when}${r.notWhen ? ` Do not choose it when ${r.notWhen}` : ""}`;
}).join("\n");

const plain = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();

/**
 * How words sound, whatever letters they were written in: "ఉందండి" and "Undandi" are the same answer. Telugu and Hindi go to
 * English letters, then doubled letters and the "h" of aspirates are dropped, so "undi"/"undhi" and "aa"/"a" agree.
 */
const sound = (s: string) => plain(toEnglishLetters(s)).replace(/([a-z])\1+/g, "$1").replace(/([bcdgjkpt])h/g, "$1");

/** The caller's own sentence that contains the quote, or undefined when they never said it. */
export function callerSaid(quote: string | undefined, turns: Turn[]): string | undefined {
  const q = plain(quote ?? "");
  if (q.length < 2) return undefined;
  const mine = turns.filter(t => t.role === "user" && t.text?.trim());
  // Whole words only, so "no" is not found inside "now".
  const hit = mine.find(t => ` ${plain(t.text)} `.includes(` ${q} `));
  if (hit) return hit.text.trim().slice(0, 300);
  // The reader quoted the caller in other letters than the recogniser wrote them (12 Dec: "ఉందండి" for "Undandi"). Match by sound.
  const qs = sound(quote ?? "");
  if (qs.length < 2) return undefined;
  const near = mine.find(t => ` ${sound(t.text)} `.includes(` ${qs} `));
  return near?.text.trim().slice(0, 300);
}

/** Words people use to put a call off, in the languages we call in. A callback needs one of these in what they said. */
const PUT_OFF = /call|later|busy|after|tomorrow|evening|morning|afternoon|tonight|meeting|office|driving|o.?clock|\b[ap]\.?m\b|\btime\b|baad|\bkal\b|shaam|vyast|tarvata|repu|malli|sayantr|बाद|कल|शाम|सुबह|बिज़ी|बिजी|व्यस्त|कॉल|फोन|फ़ोन|మీటింగ్|బిజీ|తర్వాత|తరువాత|రేపు|మళ్ళీ|మళ్లీ|సాయంత్రం|కాల్|ఫోన్|பிறகு|அப்புறம்|நாளை|ನಂತರ|ನಾಳೆ|بعد|کل|अभी|\bnot (right )?now\b|\b(sun|mon|tues|wednes|thurs|fri|satur)day\b|\bweek(end)?\b|\b(hour|minutes?)\b/i;

export interface Judged { outcome: string; said?: string }

/** Words only an answering machine says. Nobody on such a call has answered anything. */
const MACHINE = /finished recording|you may hang ?up|recording,? you may|record your message|after the (tone|beep)/i;

/**
 * Check the model's choice. It must be one of the agent's results and, where the rule asks for proof, quote words the caller
 * really said. Anything else is Unclear rather than a guess.
 */
export function judgeResult(chosen: unknown, quote: unknown, turns: Turn[], outcomes: string[], rules?: Record<string, ResultRule>): Judged {
  const outcome = typeof chosen === "string" ? outcomes.find(o => o.toLowerCase() === chosen.trim().toLowerCase()) : undefined;
  if (!outcome || turns.some(t => t.role === "user" && MACHINE.test(t.text ?? ""))) return { outcome: UNCLEAR };
  const said = callerSaid(typeof quote === "string" ? quote : undefined, turns);
  if (!ruleFor(outcome, rules).proof) return { outcome, ...(said ? { said } : {}) };
  if (!said || (isCallbackResult(outcome) && !PUT_OFF.test(said))) return { outcome: UNCLEAR };
  return { outcome, said };
}

/* ---------- Answers: proof, and results worked out from them ---------- */

/** Numbers as people say them in the languages we call in. Only whole words count, so "do" (to do) is left out. */
const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5,
  ek: 1, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5,
  okati: 1, rendu: 2, moodu: 3, nalugu: 4, aidu: 5,
  "एक": 1, "दो": 2, "तीन": 3, "चार": 4, "पांच": 5, "पाँच": 5,
  "ఒకటి": 1, "రెండు": 2, "మూడు": 3, "నాలుగు": 4, "ఐదు": 5,
};
/** Every number in the words, as digits ("four" and "4" both give 4). */
export function numbersIn(text: string): number[] {
  // "four out of five" says 4: the scale's own "five" is not an answer.
  return plain(text).replace(/\b(out of|of|upon) (5|five)\b/g, " ").split(" ").flatMap(w => /^\d{1,6}$/.test(w) ? [Number(w)] : w in NUMBER_WORDS ? [NUMBER_WORDS[w]!] : []);
}

const AGREE = new Set(["yes", "yeah", "yep", "yup", "right", "correct", "ok", "okay", "haan", "han", "ha", "ji", "sahi", "avunu", "avnu", "అవును", "సరే", "हां", "हाँ", "जी", "सही"]);
const SCALE_TALK = /scale|\b1\s*(to|-)\s*5\b|one to five/i;
/** The agent said the number back ("So that is 4 out of 5?") and the caller agreed in a few words. Asking the question itself does not count. */
function confirmedByReadBack(n: number, turns: Turn[]): boolean {
  for (let i = 0; i < turns.length - 1; i++) {
    const a = turns[i]!, b = turns[i + 1]!;
    if (a.role !== "agent" || b.role !== "user" || SCALE_TALK.test(a.text) || !numbersIn(a.text).includes(n)) continue;
    const words = plain(b.text).split(" ").filter(Boolean);
    if (words.length > 0 && words.length <= 6 && words.some(w => AGREE.has(w))) return true;
  }
  return false;
}

/**
 * Is this noted answer backed by the call? The model must quote the caller's own words. A rating or number must also be in those
 * words, be the whole of something the caller said (a key press arrives as a bare digit), or be a read-back the caller agreed to.
 * A bad speech guess ("for" for "four") is therefore never kept as a rating.
 */
export function fieldBacked(f: Pick<FieldSpec, "type">, value: unknown, quote: unknown, turns: Turn[]): boolean {
  const q = typeof quote === "string" ? quote : "";
  if (f.type === "rating" || f.type === "number") {
    const n = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(n)) return false;
    if (turns.some(t => t.role === "user" && plain(t.text ?? "") === String(n))) return true;
    // The number must stand in the caller's own sentence once the scale's "out of five" is set aside.
    if (callerSaid(q, turns) && numbersIn(q).includes(n) && turns.some(t => t.role === "user" && plain(t.text ?? "").includes(plain(q)) && numbersIn(t.text ?? "").includes(n))) return true;
    return confirmedByReadBack(n, turns);
  }
  return !!callerSaid(q, turns);
}

const present = (v: unknown) => v !== undefined && v !== null && String(v).trim() !== "";
const asBool = (v: unknown): boolean | undefined => v === true || v === false ? v : /^(yes|true)$/i.test(String(v)) ? true : /^(no|false)$/i.test(String(v)) ? false : undefined;

function holds(c: ResultCond, values: Record<string, unknown>): boolean {
  const v = values[c.field];
  if (c.empty) return !present(v);
  if (!present(v)) return false;
  if (c.yes !== undefined && asBool(v) !== c.yes) return false;
  if (c.is && !c.is.some(x => x.trim().toLowerCase() === String(v).trim().toLowerCase())) return false;
  if (c.atMost !== undefined || c.atLeast !== undefined) {
    const n = Number(v);
    if (!Number.isFinite(n) || (c.atMost !== undefined && n > c.atMost) || (c.atLeast !== undefined && n < c.atLeast)) return false;
  }
  return true;
}

const fillWhy = (text: string, values: Record<string, unknown>) => text
  .replace(/\{(\w+)\}/g, (_, k: string) => present(values[k]) ? String(values[k]).trim().slice(0, 300) : "")
  .replace(/\s+/g, " ").replace(/[\s:,;-]+\./g, ".").replace(/[\s:,;-]+$/, "").trim();

/**
 * The call's result from the noted answers. A result the caller's own words decide (`keep`) stays as the reader chose it;
 * for everything else the first rule that holds wins, so the same answers always land in the same list.
 */
export function applyResultLogic(logic: ResultLogic, values: Record<string, unknown>, ai?: Judged, rules?: Record<string, ResultRule>): Judged & { why?: string } {
  const rule = logic.rules.find(r => r.all.every(c => holds(c, values)));
  // A "closed" reading ("Already registered", "Not interested") gives way when the caller's own answers say yes to the offer
  // (11 Dec: "same number" was read as already registered after the parent said yes to the link). "Do not call" and
  // "wrong number" always stand.
  const yields = !!ai && !!rule && rules?.[ai.outcome]?.group === "closed" && !STOP.test(ai.outcome) && !/wrong number/i.test(ai.outcome);
  if (ai && logic.keep.includes(ai.outcome) && !yields) return ai;
  if (!rule) return { outcome: logic.fallback ?? UNCLEAR };
  const why = rule.why ? fillWhy(rule.why, values) : "";
  return { outcome: rule.result, ...(why ? { why } : {}) };
}
