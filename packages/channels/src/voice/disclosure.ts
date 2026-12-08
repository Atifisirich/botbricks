/** The business chooses whether the opening line says it is AI. The agent never claims to be human, and says it is AI when asked (see the call prompt). */
export const AI_DISCLOSURE = "automated assistant";
/** Accepts "automated assistant", "automated AI assistant" and "AI assistant". */
const DISCLOSURE_RE = /automated\s+(ai\s+)?assistant|\bAI\s+assistant/i;
/** Adds the recording notice when the call is recorded. The name is kept for its callers. */
export function enforceDisclosure(opening: string, businessName: string, recording: boolean): string {
  let line = opening.trim();
  if (!line) line = `Hello, this is a call from ${businessName}.`;
  if (recording && !/record/i.test(line)) line += " This call may be recorded.";
  return line;
}
export function hasDisclosure(opening: string) { return DISCLOSURE_RE.test(opening); }

/** Opt-out phrases (en/hi/te/ur transliterated) that trigger DNC. */
const OPT_OUT = [/do not call/i, /don'?t call/i, /stop calling/i, /remove (me|my number)/i, /not interested.*(call|contact)/i, /mat karo call/i, /call mat/i, /phone cheyaddu/i, /call na karen/i];
export const isOptOut = (utterance: string) => OPT_OUT.some(r => r.test(utterance));
