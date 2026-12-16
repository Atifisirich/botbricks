/**
 * Families with several children at a school: one parent, one phone number, one call about every child.
 * A contact keeps its children as two columns, listed in the same order:
 *   child_name = "Riyana, Ryaan and Eshan"   stage = "Stage 2, Stage 2, Stage 5"
 * Scripts get them paired, so a name never loses its class: {{children}} = "Riyana (Stage 2), Ryaan (Stage 2) and Eshan (Stage 5)".
 */
export interface Child { name: string; stage: string }

export const MAX_CHILDREN = 6;

const splitNames = (s: string) => s.split(/\s*[,;&/]\s*|\s+and\s+/i).map(x => x.trim()).filter(Boolean);
/** Empty places are kept, so "Stage 2, , Stage 5" still lines up with three names. */
const splitStages = (s: string) => s.split(/[;,]/).map(x => x.trim());

/** "A", "A and B", "A, B and C". */
export function sayList(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/** The children of a contact, in order, from child_name and stage (or student_name / class). */
export function familyOf(vars: Record<string, unknown>): Child[] {
  const get = (...keys: string[]) => { for (const k of keys) { const v = vars[k]; if (typeof v === "string" && v.trim()) return v.trim(); } return ""; };
  const names = splitNames(get("child_name", "student_name", "children_names"));
  if (!names.length) return [];
  const stage = get("stage", "class", "grade");
  if (names.length === 1) return [{ name: names[0]!, stage }];
  const stages = splitStages(stage);
  // One class for several children means they share it; otherwise pair them up in order.
  return names.slice(0, MAX_CHILDREN).map((name, i) => ({ name, stage: stages.length === 1 ? stages[0]! : stages[i] ?? "" }));
}

/** Write children back as the child_name and stage columns. */
export function familyColumns(kids: Child[]): { child_name: string; stage?: string } {
  const stages = kids.map(k => k.stage);
  return { child_name: sayList(kids.map(k => k.name)), ...(stages.some(Boolean) ? { stage: stages.join(", ") } : {}) };
}

/**
 * Extra script variables for a contact with children:
 *   children      "Riyana (Stage 2) and Ryaan (Stage 2)"
 *   child_count   "2"
 *   child_1 … child_6, stage_1 … stage_6 (only when not already set by the sheet)
 * A contact without children gets nothing.
 */
export function familyVars(vars: Record<string, unknown>): Record<string, string> {
  const kids = familyOf(vars);
  if (!kids.length) return {};
  const out: Record<string, string> = {
    children: sayList(kids.map(k => k.stage ? `${k.name} (${k.stage})` : k.name)),
    child_count: String(kids.length),
  };
  kids.forEach((k, i) => {
    if (!vars[`child_${i + 1}`]) out[`child_${i + 1}`] = k.name;
    if (k.stage && !vars[`stage_${i + 1}`]) out[`stage_${i + 1}`] = k.stage;
  });
  return out;
}
