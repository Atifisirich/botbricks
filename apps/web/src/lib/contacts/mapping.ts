import type { ImportRow } from "@botbricks/core";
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
export function joinSiblings(row: Record<string, string>): void {
  const kids: { name: string; stage: string }[] = [];
  for (let n = 1; n <= 6; n++) {
    const name = row[`student_${n}`] || row[`child_${n}`];
    if (name) kids.push({ name, stage: row[`stage_${n}`] || row[`class_${n}`] || "" });
  }
  if (!kids.length) return;
  const names = kids.map(k => k.name);
  if (!row.child_name) row.child_name = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]!;
  const stages = kids.map(k => k.stage).filter(Boolean);
  if (!row.stage && stages.length) row.stage = stages.join(", ");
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
