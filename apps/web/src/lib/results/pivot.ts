/** Pure helpers that turn conversation rows + extracted values into a one-row-per-contact table. No I/O here. */

export interface FieldDef { key: string; label: string; type: string; options?: unknown }

export interface ResultRow {
  conversationId: string;
  contactName: string | null;
  contactPhone: string | null;
  campaignName: string | null;
  status: string;
  outcome: string | null;
  attempts: number;
  durationSec: number | null;
  sentiment: number | null;
  startedAt: Date | string | null;
  actioned: boolean;
  assignedTo: string | null;
  assignedName: string | null;
  notes: string | null;
  values: Record<string, unknown>;
}

export function sentimentLabel(s: number | null | undefined): "Positive" | "Neutral" | "Negative" | "—" {
  if (s == null || Number.isNaN(Number(s))) return "—";
  return s >= 0.3 ? "Positive" : s <= -0.3 ? "Negative" : "Neutral";
}

export function formatDuration(sec: number | null | undefined): string {
  if (sec == null) return "—";
  const m = Math.floor(sec / 60), s = sec % 60;
  return m ? `${m}m ${String(s).padStart(2, "0")}s` : `${s}s`;
}

const YES = new Set(["yes", "true", "y", "1"]), NO = new Set(["no", "false", "n", "0"]);
/** Human-readable cell for one collect field value. Missing values show as an empty string. */
export function formatFieldValue(type: string, v: unknown): string {
  if (v === null || v === undefined || v === "") return "";
  if (type === "yes_no") {
    const s = String(v).trim().toLowerCase();
    return YES.has(s) ? "Yes" : NO.has(s) ? "No" : String(v);
  }
  if (Array.isArray(v)) return v.map(x => formatFieldValue(type, x)).join(", ");
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/** One value per defined collect field, in field order. */
export function fieldCells(row: Pick<ResultRow, "values">, fields: FieldDef[]): string[] {
  return fields.map(f => formatFieldValue(f.type, row.values?.[f.key]));
}

export const FIXED_HEADERS = ["Contact", "Phone", "Campaign", "Outcome", "Call status", "Attempts", "Duration", "Sentiment", "Called at", "Actioned", "Assigned to", "Notes"] as const;

export function exportHeader(fields: FieldDef[]): string[] {
  return [...FIXED_HEADERS.slice(0, 3), ...fields.map(f => f.label), ...FIXED_HEADERS.slice(3)];
}

const iso = (d: Date | string | null) => d ? new Date(d).toISOString() : "";
/** Header + body for CSV/XLSX: contact columns, one column per field, then outcome/attempts/etc. */
export function exportMatrix(rows: ResultRow[], fields: FieldDef[]): { header: string[]; body: string[][] } {
  return {
    header: exportHeader(fields),
    body: rows.map(r => [
      r.contactName ?? "", r.contactPhone ?? "", r.campaignName ?? "",
      ...fieldCells(r, fields),
      r.outcome ?? "", r.status, String(r.attempts), r.durationSec == null ? "" : String(r.durationSec),
      r.sentiment == null ? "" : String(r.sentiment), iso(r.startedAt), r.actioned ? "Yes" : "No", r.assignedName ?? "", r.notes ?? "",
    ]),
  };
}

/** Neutralise spreadsheet formula injection: cells starting with = @ or a +/- that is not a plain number get a leading apostrophe. */
export function safeCell(s: string): string {
  if (/^[=@\t\r]/.test(s) || /^[+-](?![\d\s().-]*$)/.test(s)) return `'${s}`;
  return s;
}

export function toCsv(m: { header: string[]; body: string[][] }): string {
  const esc = (s: string) => { const t = safeCell(s); return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  return "﻿" + [m.header, ...m.body].map(r => r.map(esc).join(",")).join("\r\n") + "\r\n";
}
