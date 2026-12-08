/** Client-safe constants (no server-only imports) shared by the builder UI and the validation schema. */
export const LANGUAGES = [
  { code: "en", label: "English" }, { code: "hi", label: "Hindi" }, { code: "te", label: "Telugu" },
  { code: "kn", label: "Kannada" }, { code: "ta", label: "Tamil" }, { code: "ur", label: "Urdu" },
] as const;
export type LanguageCode = (typeof LANGUAGES)[number]["code"];

export const FIELD_KEY_RE = /^[a-z_][a-z0-9_]{0,63}$/;
export const FIELD_TYPES = ["yes_no", "choice", "date", "number", "rating", "text"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];
export const FIELD_TYPE_LABELS: Record<FieldType, string> = { yes_no: "Yes / No", choice: "Choice", date: "Date", number: "Number", rating: "Rating (1-5)", text: "Free text" };
export const VOICEMAIL_MODES = ["hangup", "hangup_and_retry", "leave_message"] as const;
export type VoicemailMode = (typeof VOICEMAIL_MODES)[number];
export const VOICEMAIL_LABELS: Record<VoicemailMode, string> = { hangup: "Hang up", hangup_and_retry: "Hang up and try again later", leave_message: "Leave a short message" };
export const MAX_DURATION_MIN = 30, MAX_DURATION_MAX = 1800;

/** Placeholders every call fills by itself; any other {{key}} comes from a column in the contact list. */
export const BUILT_IN_VARS = ["contact_name", "name", "business_name"] as const;
const PLACEHOLDER = /\{\{\s*(\w+)\s*\}\}/g;
/** Details that mean "the person being called". The sheet's name column takes their heading, so a name is never typed twice. */
export const CALLED_PERSON_KEYS = ["parent_name", "guardian_name", "customer_name", "patient_name", "member_name", "full_name"] as const;
export const calledPersonDetail = <T extends { key: string }>(details: T[]): T | undefined => details.find(d => (CALLED_PERSON_KEYS as readonly string[]).includes(d.key));
/** Distinct {{keys}} used in the given texts, in order of first use. */
export const placeholdersIn = (...texts: string[]): string[] => [...new Set(texts.flatMap(t => [...t.matchAll(PLACEHOLDER)].map(m => m[1]!)))];
/** The same filling a real call does: an unknown or empty value becomes nothing. */
export const fillPlaceholders = (text: string, vars: Record<string, string>) => text.replace(PLACEHOLDER, (_, k: string) => vars[k] ?? "");
/** Column placeholders (not filled automatically) used by an agent. */
export const columnVarsIn = (...texts: string[]) => placeholdersIn(...texts).filter(k => !(BUILT_IN_VARS as readonly string[]).includes(k));

/** Turn a human label into a valid field key, e.g. "Preferred visit date" -> "preferred_visit_date". */
export function slugifyKey(label: string): string {
  let k = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 64);
  if (/^[0-9]/.test(k)) k = "f_" + k;
  return k.slice(0, 64) || "field";
}
