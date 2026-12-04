/** Normalize Indian numbers to E.164 (+91XXXXXXXXXX). Returns null if invalid. */
export function toE164IN(raw: string): string | null {
  if (!raw) return null;
  let d = raw.replace(/[^\d+]/g, "");
  if (d.startsWith("+")) {
    d = d.slice(1);
    if (!d.startsWith("91")) return null;
    d = d.slice(2);
  } else if (d.startsWith("0091")) d = d.slice(4);
  else if (d.startsWith("91") && d.length === 12) d = d.slice(2);
  else if (d.startsWith("0") && d.length === 11) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? `+91${d}` : null;
}

export interface ImportRow { name: string; phone: string; [k: string]: string }
export interface ImportResult<T extends ImportRow> {
  valid: (T & { phone: string })[];
  invalid: { row: T; reason: string }[];
  duplicates: T[];
}
export function normalizeImport<T extends ImportRow>(rows: T[]): ImportResult<T> {
  const seen = new Set<string>();
  const out: ImportResult<T> = { valid: [], invalid: [], duplicates: [] };
  for (const row of rows) {
    if (!row.name?.trim()) { out.invalid.push({ row, reason: "missing name" }); continue; }
    const p = toE164IN(row.phone);
    if (!p) { out.invalid.push({ row, reason: "invalid phone" }); continue; }
    if (seen.has(p)) { out.duplicates.push(row); continue; }
    seen.add(p);
    out.valid.push({ ...row, phone: p });
  }
  return out;
}
