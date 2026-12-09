/**
 * What each call result means, and the proof it needs. The voice server (end of call) and the website (reading a call again)
 * both use this, so a result is judged the same way wherever it is decided.
 */
import type { ResultRule, Turn } from "./types";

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

/** The caller's own sentence that contains the quote, or undefined when they never said it. */
export function callerSaid(quote: string | undefined, turns: Turn[]): string | undefined {
  const q = plain(quote ?? "");
  if (q.length < 2) return undefined;
  const mine = turns.filter(t => t.role === "user" && t.text?.trim());
  // Whole words only, so "no" is not found inside "now".
  const hit = mine.find(t => ` ${plain(t.text)} `.includes(` ${q} `));
  return hit?.text.trim().slice(0, 300);
}

/** Words people use to put a call off, in the languages we call in. A callback needs one of these in what they said. */
const PUT_OFF = /call|later|busy|after|tomorrow|evening|morning|afternoon|tonight|meeting|office|driving|o.?clock|\b[ap]\.?m\b|\btime\b|baad|\bkal\b|shaam|vyast|tarvata|repu|malli|sayantr|बाद|कल|शाम|सुबह|बिज़ी|बिजी|व्यस्त|कॉल|फोन|फ़ोन|మీటింగ్|బిజీ|తర్వాత|తరువాత|రేపు|మళ్ళీ|మళ్లీ|సాయంత్రం|కాల్|ఫోన్|பிறகு|அப்புறம்|நாளை|ನಂತರ|ನಾಳೆ|بعد|کل/i;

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
