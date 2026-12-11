/** The business chooses whether the opening line says it is AI. The agent never claims to be human, and says it is AI when asked (see the call prompt). */
export const AI_DISCLOSURE = "automated assistant";
/** Accepts "automated assistant", "automated AI assistant" and "AI assistant". */
const DISCLOSURE_RE = /automated\s+(ai\s+)?assistant|\bAI\s+assistant/i;
/** A script that has the agent introduce itself "on a recorded line" gives the notice there, not in the opening line. */
export const noticeInScript = (script?: string) => /\b(on a recorded line|(this )?call is (being )?recorded|record avutundi|record ho rahi)\b|record\s*అవుతుంది|రికార్డ్\s*అవుతుంది|record\s*हो\s*रही|रिकॉर्ड\s*हो\s*रही/i.test(script ?? "");
/** Whether spoken words tell the person about recording (the word is usually said in English in Hindi and Telugu too). */
export const mentionsRecording = (text: string) => /record|रिकॉर्ड|रिकार्ड|రికార్డ/i.test(text);
/** Adds the recording notice when the call is recorded. The name is kept for its callers. */
export function enforceDisclosure(opening: string, businessName: string, recording: boolean, script?: string): string {
  let line = opening.trim();
  if (!line) line = `Hello, this is a call from ${businessName}.`;
  if (recording && !mentionsRecording(line) && !noticeInScript(script)) line += " This call may be recorded.";
  return line;
}
export function hasDisclosure(opening: string) { return DISCLOSURE_RE.test(opening); }

/** Opt-out phrases (en/hi/te/ur transliterated) that trigger DNC. */
const OPT_OUT = [/do not call/i, /don'?t call/i, /stop calling/i, /remove (me|my number)/i, /not interested.*(call|contact)/i, /mat karo call/i, /call mat/i, /phone cheyaddu/i, /call na karen/i];
export const isOptOut = (utterance: string) => OPT_OUT.some(r => r.test(utterance));
