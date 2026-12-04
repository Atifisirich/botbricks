import Papa from "papaparse";
import ExcelJS from "exceljs";
import { UserError } from "../campaigns/common";

export const MAX_IMPORT_ROWS = 10_000;
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

export interface ParsedSheet { headers: string[]; rows: Record<string, string>[]; truncated: boolean }

/** Make header names unique and non-empty so the mapping step can refer to them. */
export function cleanHeaders(raw: unknown[]): string[] {
  const seen = new Map<string, number>();
  return raw.map((h, i) => {
    let name = String(h ?? "").replace(/^﻿/, "").trim() || `Column ${i + 1}`;
    const n = (seen.get(name.toLowerCase()) ?? 0) + 1;
    seen.set(name.toLowerCase(), n);
    if (n > 1) name = `${name} (${n})`;
    return name;
  });
}

/** Turn a grid of cells (first row = headers) into row objects. Blank rows are dropped. */
export function sheetFromMatrix(matrix: unknown[][]): ParsedSheet {
  const [head, ...body] = matrix;
  if (!head || head.every(c => String(c ?? "").trim() === "")) throw new UserError("The file looks empty. The first row should contain column names such as Name and Phone.");
  const headers = cleanHeaders(head);
  const rows: Record<string, string>[] = [];
  for (const line of body) {
    if (line.every(c => String(c ?? "").trim() === "")) continue;
    const r: Record<string, string> = {};
    headers.forEach((h, i) => { r[h] = String(line[i] ?? "").trim(); });
    rows.push(r);
  }
  const truncated = rows.length > MAX_IMPORT_ROWS;
  return { headers, rows: truncated ? rows.slice(0, MAX_IMPORT_ROWS) : rows, truncated };
}

export function parseCsv(text: string): ParsedSheet {
  const res = Papa.parse<string[]>(text.replace(/^﻿/, ""), { header: false, skipEmptyLines: "greedy" });
  const fatal = res.errors.find(e => e.type === "Quotes");
  if (fatal) throw new UserError(`We could not read this CSV (${fatal.message}). Please check the file and try again.`);
  return sheetFromMatrix(res.data);
}

function cellText(v: ExcelJS.CellValue): string {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    const o = v as unknown as Record<string, unknown>;
    if (Array.isArray(o.richText)) return (o.richText as { text: string }[]).map(t => t.text).join("");
    if ("result" in o) return cellText(o.result as ExcelJS.CellValue);
    if (typeof o.text === "string") return o.text;
    return "";
  }
  return String(v);
}

export async function parseXlsx(data: ArrayBuffer | Uint8Array): Promise<ParsedSheet> {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(data as ArrayBuffer); }
  catch { throw new UserError("We could not open this Excel file. Please save it as .xlsx (or export as CSV) and try again."); }
  const ws = wb.worksheets[0];
  if (!ws) throw new UserError("This Excel file has no sheets.");
  const matrix: unknown[][] = [];
  ws.eachRow({ includeEmpty: false }, row => {
    const cells: string[] = [];
    for (let i = 1; i <= ws.columnCount; i++) cells.push(cellText(row.getCell(i).value));
    matrix.push(cells);
  });
  return sheetFromMatrix(matrix);
}

/** Parse an uploaded CSV or XLSX by file name. */
export async function parseUpload(fileName: string, data: Uint8Array): Promise<ParsedSheet> {
  if (data.byteLength === 0) throw new UserError("The file is empty.");
  if (data.byteLength > MAX_IMPORT_BYTES) throw new UserError("This file is larger than 5 MB. Please split it into smaller files.");
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".xlsx")) return parseXlsx(data);
  if (lower.endsWith(".csv") || lower.endsWith(".txt")) return parseCsv(new TextDecoder("utf-8").decode(data));
  if (lower.endsWith(".xls")) throw new UserError("Old .xls files are not supported. Please save the file as .xlsx or .csv and upload it again.");
  throw new UserError("Please upload a .csv or .xlsx file.");
}
