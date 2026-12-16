import { MAX_CHILDREN, familyColumns, familyOf, toE164IN, type Child, type ImportRow } from "@botbricks/core";
import { UserError } from "../campaigns/common";

export interface ColumnMapping {
  name: string;
  phone: string;
  /** optional column holding comma-separated tags per row */
  tags?: string;
  /** file header -> variable key usable as {{key}} in scripts */
  custom: Record<string, string>;
}

const NAME_HINTS = ["name", "full name", "contact name", "parent name", "customer name", "guardian name", "patient name", "member name"];
const PHONE_HINTS = ["phone", "mobile", "mobile number", "phone number", "contact number", "whatsapp", "number", "contact no", "mobile no"];

/** `Fee Due (₹)` -> `fee_due`. Always matches the collect_fields key pattern ^[a-z_][a-z0-9_]{0,63}$. */
export function toVariableKey(header: string): string {
  let k = header.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 64);
  if (!k) k = "field";
  if (/^[0-9]/.test(k)) k = `f_${k}`.slice(0, 64);
  return k;
}

export function guessMapping(headers: string[]): ColumnMapping {
  const lc = headers.map(h => h.trim().toLowerCase());
  const find = (hints: string[], skip: string) => {
    for (const h of hints) { const i = lc.indexOf(h); if (i >= 0 && headers[i] !== skip) return headers[i]!; }
    const i = lc.findIndex((x, j) => headers[j] !== skip && hints.some(h => x.includes(h)));
    return i >= 0 ? headers[i]! : "";
  };
  const phone = find(PHONE_HINTS, "");
  const name = find(NAME_HINTS, phone);
  const tagsCol = headers.find(h => /^tags?$/i.test(h.trim()));
  const custom: Record<string, string> = {};
  const used = new Set<string>(["name", "phone"]);
  for (const h of headers) {
    if (h === name || h === phone || h === tagsCol) continue;
    let k = toVariableKey(h);
    while (used.has(k)) k = `${k}_2`.slice(0, 64);
    used.add(k); custom[h] = k;
  }
  return { name, phone, ...(tagsCol ? { tags: tagsCol } : {}), custom };
}

/** Check a mapping against the file's headers; returns plain-English problems (empty = ok). */
export function validateMapping(m: ColumnMapping, headers: string[]): string[] {
  const errs: string[] = [];
  const has = (h: string) => headers.includes(h);
  if (!m.name) errs.push("Choose which column holds the contact's name.");
  else if (!has(m.name)) errs.push(`The column "${m.name}" is not in the file.`);
  if (!m.phone) errs.push("Choose which column holds the phone number.");
  else if (!has(m.phone)) errs.push(`The column "${m.phone}" is not in the file.`);
  if (m.name && m.name === m.phone) errs.push("Name and phone cannot be the same column.");
  const keys = new Set<string>();
  for (const [h, k] of Object.entries(m.custom)) {
    if (!has(h)) { errs.push(`The column "${h}" is not in the file.`); continue; }
    if (!/^[a-z_][a-z0-9_]{0,63}$/.test(k)) errs.push(`"${k}" is not a valid variable name. Use lowercase letters, digits and underscores.`);
    else if (k === "name" || k === "phone") errs.push(`"${k}" is reserved; pick another variable name for column "${h}".`);
    else if (keys.has(k)) errs.push(`Two columns use the variable {{${k}}}. Give each a different name.`);
    keys.add(k);
  }
  return errs;
}

/** Lowercase, trimmed, comma-free, unique tags. */
export function normalizeTags(input: string | string[] | undefined | null): string[] {
  const parts = Array.isArray(input) ? input : String(input ?? "").split(",");
  const out: string[] = [];
  for (const p of parts) {
    const t = p.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 40);
    if (t && !out.includes(t)) out.push(t);
  }
  return out.slice(0, 20);
}

/**
 * A family sheet with "Student 1, Stage 1, Student 2, Stage 2 ..." is one parent with several children, called once.
 * Scripts and the dashboard read them as {{child_name}} and {{stage}}, listed in the same order.
 */
const KID = "(?:child|student|kid|ward|son|daughter)";
const CLASS = "(?:stage|class|grade|standard|std)";
/** "Child 1", "Child1", "Child 1 Name", "Child Name 1", "Student 2" ... as column keys. */
const NAME_COL = new RegExp(`^${KID}_?(\\d)(?:_name)?$|^${KID}_?name_?(\\d)$`);
/** "Stage 1", "Class1", "Grade 2", "Child 1 Stage", "Child 1 Class" ... */
const CLASS_COL = new RegExp(`^${CLASS}_?(\\d)$|^${KID}_?(\\d)_?${CLASS}$`);

export function joinSiblings(row: Record<string, string>): void {
  const names: Record<number, string> = {}, classes: Record<number, string> = {};
  for (const [k, v] of Object.entries(row)) {
    if (typeof v !== "string" || !v.trim()) continue;
    const nm = NAME_COL.exec(k), cl = CLASS_COL.exec(k);
    if (nm) names[Number(nm[1] ?? nm[2])] ??= v.trim();
    else if (cl) classes[Number(cl[1] ?? cl[2])] ??= v.trim();
  }
  const kids: Child[] = [];
  for (let n = 1; n <= MAX_CHILDREN; n++) if (names[n]) kids.push({ name: names[n]!, stage: classes[n] ?? "" });
  if (!kids.length || row.child_name) return;
  const cols = familyColumns(kids);
  row.child_name = cols.child_name;
  if (!row.stage && cols.stage) row.stage = cols.stage;
}

/**
 * A sheet with one row per child repeats the parent's number. Those rows are one family: they become one contact with all the
 * children (child_name and stage listed in the same order), instead of the later rows being skipped as repeated numbers.
 * Rows with no child name are left alone, so ordinary repeated numbers are still caught. Returns the rows to import and how many
 * rows were folded into an earlier one.
 */
export function mergeFamilies<T extends ImportRow>(rows: T[]): { rows: T[]; folded: number } {
  const first = new Map<string, { row: T; kids: Child[] }>();
  const out: T[] = [];
  let folded = 0;
  for (const r of rows) {
    const vars = r as unknown as Record<string, string>;
    const kids = familyOf(vars);
    const key = toE164IN(r.phone ?? "") ?? "";
    const seen = key && kids.length ? first.get(key) : undefined;
    if (!seen) {
      out.push(r);
      if (key && kids.length && !first.has(key)) first.set(key, { row: r, kids });
      continue;
    }
    for (const k of kids) if (seen.kids.length < MAX_CHILDREN && !seen.kids.some(s => s.name.toLowerCase() === k.name.toLowerCase())) seen.kids.push(k);
    const target = seen.row as unknown as Record<string, string>;
    // Fill what the first row left empty (a parent name on the second row, a branch, ...).
    for (const [k, v] of Object.entries(vars)) if (k !== "__tags" && typeof v === "string" && v && !target[k]) target[k] = v;
    const cols = familyColumns(seen.kids);
    target.child_name = cols.child_name;
    if (cols.stage) target.stage = cols.stage; else delete target.stage;
    folded++;
  }
  return { rows: out, folded };
}

export interface MappedRow extends ImportRow { __tags: string }
/** Apply the mapping to raw sheet rows. Tags travel in a reserved key that import strips again. */
export function applyMapping(rows: Record<string, string>[], m: ColumnMapping): MappedRow[] {
  const errs = rows[0] ? validateMapping(m, Object.keys(rows[0])) : [];
  if (errs.length) throw new UserError(errs[0]!);
  return rows.map(r => {
    const out: MappedRow = { name: (r[m.name] ?? "").trim(), phone: (r[m.phone] ?? "").trim(), __tags: m.tags ? (r[m.tags] ?? "") : "" };
    // A script may use the column's own heading, e.g. {{parent_name}}, so keep it under that name too.
    const own = toVariableKey(m.name);
    if (!["name", "phone", "contact_name", "business_name", "field"].includes(own) && out.name) out[own] = out.name;
    for (const [h, k] of Object.entries(m.custom)) {
      const v = (r[h] ?? "").trim();
      if (v) out[k] = v;
    }
    joinSiblings(out as unknown as Record<string, string>);
    return out;
  });
}
