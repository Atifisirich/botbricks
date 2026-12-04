/** AI disclosure is mandatory (spec §10) and cannot be removed from the opening line. */
export const AI_DISCLOSURE = "automated assistant";
export function enforceDisclosure(opening: string, businessName: string, recording: boolean): string {
  let line = opening.trim();
  if (!line.toLowerCase().includes(AI_DISCLOSURE)) line = `Hello, this is an automated assistant calling on behalf of ${businessName}. ${line}`;
  if (recording && !/record/i.test(line)) line += " This call may be recorded.";
  return line;
}
export function hasDisclosure(opening: string) { return opening.toLowerCase().includes(AI_DISCLOSURE); }

/** Opt-out phrases (en/hi/te/ur transliterated) that trigger DNC. */
const OPT_OUT = [/do not call/i, /don'?t call/i, /stop calling/i, /remove (me|my number)/i, /not interested.*(call|contact)/i, /mat karo call/i, /call mat/i, /phone cheyaddu/i, /call na karen/i];
export const isOptOut = (utterance: string) => OPT_OUT.some(r => r.test(utterance));
