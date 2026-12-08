/** AI disclosure is mandatory (spec §10) and cannot be removed from the opening line. */
export const AI_DISCLOSURE = "automated assistant";
/** Accepts "automated assistant", "automated AI assistant" and "AI assistant". */
const DISCLOSURE_RE = /automated\s+(ai\s+)?assistant|\bAI\s+assistant/i;
export function enforceDisclosure(opening: string, businessName: string, recording: boolean): string {
  let line = opening.trim();
  if (!DISCLOSURE_RE.test(line)) line = `Hello, this is an automated assistant calling on behalf of ${businessName}. ${line}`;
  if (recording && !/record/i.test(line)) line += " This call may be recorded.";
  return line;
}
export function hasDisclosure(opening: string) { return DISCLOSURE_RE.test(opening); }

/** Opt-out phrases (en/hi/te/ur transliterated) that trigger DNC. */
const OPT_OUT = [/do not call/i, /don'?t call/i, /stop calling/i, /remove (me|my number)/i, /not interested.*(call|contact)/i, /mat karo call/i, /call mat/i, /phone cheyaddu/i, /call na karen/i];
export const isOptOut = (utterance: string) => OPT_OUT.some(r => r.test(utterance));
