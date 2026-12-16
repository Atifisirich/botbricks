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
/**
 * Placeholders worked out from another column on every call (see familyVars in @botbricks/core): {{children}} pairs each name in
 * child_name with its class in stage, so the sheet only needs the child_name column.
 */
const FROM_COLUMN = (k: string): string => /^(children|child_count|child_[1-6])$/.test(k) ? "child_name" : /^stage_[1-6]$/.test(k) ? "stage" : k;
/** Column placeholders (not filled automatically) used by an agent. */
export const columnVarsIn = (...texts: string[]) => [...new Set(placeholdersIn(...texts).filter(k => !(BUILT_IN_VARS as readonly string[]).includes(k)).map(FROM_COLUMN))];

/** What the business wants to see after the calls. */
export interface DashboardPlan { goal: string; breakdowns: string[] }
export interface Chart { key: string; label: string; from: "answer" | "sheet" }
/** "Urgency (never ask)..." -> "Urgency", so chart titles stay short. */
export const shortLabel = (label: string) => label.split(/[(,.:]/)[0]!.trim() || label;
/** The charts for an agent: the ones chosen, else every answer that can be counted. */
export function chartsFor(plan: DashboardPlan | undefined, fields: { key: string; label: string; type: string }[], details: { key: string; label: string }[] = []): Chart[] {
  const keys = plan?.breakdowns.length ? plan.breakdowns : fields.filter(f => ["choice", "yes_no", "rating"].includes(f.type)).slice(0, 6).map(f => f.key);
  return keys.flatMap((key): Chart[] => {
    const field = fields.find(f => f.key === key), detail = details.find(d => d.key === key);
    return field ? [{ key, label: shortLabel(field.label), from: "answer" }] : detail ? [{ key, label: shortLabel(detail.label), from: "sheet" }] : [];
  });
}
/** The order of the to-do list. With a plan it is the business's own order of results; without one, the most pressing names first. */
export function actRank(result: string, results: string[], planned: boolean): number {
  if (planned) { const at = results.indexOf(result); return at < 0 ? results.length : at; }
  return /urgent/i.test(result) ? -1 : /call.?back/i.test(result) ? 0 : /person|human/i.test(result) ? 1 : 2;
}

/** The columns of the contact sheet this agent needs, with one example row. */
export function sampleSheet(c: { openingLine: string; instructions: string; overview?: string; style?: string; rules?: string; details?: { key: string; label: string; example?: string }[] }): { header: string[]; row: string[] } {
  const details = c.details ?? [];
  const script = columnVarsIn(c.openingLine, c.instructions, c.overview ?? "", c.style ?? "", c.rules ?? "");
  // When the agent already asks for the parent's (or customer's) name, that column IS the name column.
  const person = calledPersonDetail(details) ?? calledPersonDetail(script.map(key => ({ key, label: key.replaceAll("_", " "), example: "" })));
  const rest = details.filter(d => d.key !== person?.key);
  const used = script.filter(k => k !== person?.key && !details.some(d => d.key === k));
  return {
    header: [person?.label ?? "Name", "Phone", ...rest.map(d => d.label), ...used.map(k => k.replaceAll("_", " "))],
    row: [person?.example || "Example Parent", "9876543210", ...rest.map(d => d.example ?? ""), ...used.map(() => "")],
  };
}

/** Turn a human label into a valid field key, e.g. "Preferred visit date" -> "preferred_visit_date". */
export function slugifyKey(label: string): string {
  let k = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 64);
  if (/^[0-9]/.test(k)) k = "f_" + k;
  return k.slice(0, 64) || "field";
}
