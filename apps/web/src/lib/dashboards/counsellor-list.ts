import ExcelJS from "exceljs";
import type { BranchIds } from "../auth/branch";
import type { Q } from "../campaigns/common";
import { getCampaign } from "../campaigns/service";
import { loadPeople, type Bucket, type Person } from "./buckets";

/**
 * The call list handed to counsellors who do not use the dashboard: each interested parent's name, number and
 * category (send the link, call back, wants a person), and nothing else.
 */
export interface Lead { name: string; phone: string; category: string }
export interface Loaded { people: Person[]; buckets: Bucket[] }

const last10 = (phone: string) => phone.replace(/\D/g, "").slice(-10);
const phoneText = (phone: string) => /^\+?91\d{10}$/.test(phone.replace(/[\s-]/g, "")) ? `${last10(phone).slice(0, 5)} ${last10(phone).slice(5)}` : phone;
const ist = (at: Date) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true }).format(at);
// "Already a student" and the like are followed up by staff, but those parents are not interested in the offer.
const wanted = (b: Bucket) => b.group === "act" && !/^already\b/i.test(b.label);

/**
 * One row per phone number, grouped by category: the latest real answer decides. Someone who later said no, asked us to
 * stop, or was already ticked off is left out; a later unanswered call changes nothing.
 */
export function pickLeads(campaigns: Loaded[]): Lead[] {
  const latest = new Map<string, { p: Person; bucket: Bucket }>();
  const blocked = new Set<string>(), labels: string[] = [];
  for (const { people, buckets } of campaigns) {
    for (const b of buckets) if (wanted(b) && !labels.includes(b.label)) labels.push(b.label);
    const byKey = new Map(buckets.map(b => [b.key, b]));
    for (const p of people) {
      const bucket = byKey.get(p.bucket), phone = last10(p.phone);
      if (p.onDncList || p.bucket === "dnc") blocked.add(phone);
      if (!bucket || bucket.group === "open") continue;
      const had = latest.get(phone);
      if (!had || (p.callAt?.getTime() ?? 0) > (had.p.callAt?.getTime() ?? 0)) latest.set(phone, { p, bucket });
    }
  }
  const waiting = [...latest].filter(([phone, v]) => !blocked.has(phone) && wanted(v.bucket) && !v.p.actioned).map(([, v]) => v);
  return labels.flatMap(label => waiting.filter(v => v.bucket.label === label)
    .sort((a, b) => (b.p.callAt?.getTime() ?? 0) - (a.p.callAt?.getTime() ?? 0))
    .map(v => ({ name: v.p.name, phone: phoneText(v.p.phone), category: label })));
}

/** One campaign's list. Null when the member may not see that campaign. */
export async function loadLeadList(db: Q, tenantId: string, campaignId: string, branchIds?: BranchIds): Promise<{ campaign: string; leads: Lead[] } | null> {
  const c = await getCampaign(db, tenantId, campaignId, branchIds);
  if (!c) return null;
  return { campaign: String(c.name), leads: pickLeads([await loadPeople(db, tenantId, c, branchIds)]) };
}

/* ---------- the workbook ---------- */

const COLOURS = ["FF1D4ED8", "FFB45309", "FF047857", "FF6D28D9", "FFBE123C", "FF0F766E"];
const thin = { style: "thin" as const, color: { argb: "FFD7DCE3" } };
const fill = (argb: string) => ({ type: "pattern" as const, pattern: "solid" as const, fgColor: { argb } });

export async function counsellorWorkbook(leads: Lead[], title: string, now = new Date()): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Call list", {
    views: [{ state: "frozen", ySplit: 3, showGridLines: false }],
    pageSetup: { orientation: "portrait", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: "3:3" },
  });
  [7, 32, 20, 36].forEach((width, i) => { ws.getColumn(i + 1).width = width; });
  const categories = [...new Set(leads.map(l => l.category))];
  ws.getCell("A1").value = title;
  ws.getCell("A1").font = { name: "Calibri", size: 15, bold: true };
  ws.getRow(1).height = 24;
  ws.getCell("A2").value = `${leads.length} parents to call  ·  ${categories.map(c => `${c}: ${leads.filter(l => l.category === c).length}`).join("  ·  ") || "nobody yet"}  ·  ${ist(now)}`;
  ws.getCell("A2").font = { name: "Calibri", size: 10, color: { argb: "FF6B7280" } };
  const head = ws.getRow(3);
  head.height = 24;
  ["No.", "Name", "Phone", "Category"].forEach((text, i) => {
    const cell = head.getCell(i + 1);
    cell.value = text;
    cell.font = { name: "Calibri", size: 12, bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = fill("FF1F2937");
    cell.alignment = { vertical: "middle" };
  });
  leads.forEach((l, i) => {
    const row = ws.getRow(4 + i);
    row.height = 20;
    [i + 1, l.name, l.phone, l.category].forEach((value, at) => {
      const cell = row.getCell(at + 1);
      cell.value = value;
      cell.alignment = { vertical: "middle", horizontal: at === 0 ? "center" : "left" };
      cell.border = { bottom: thin };
      cell.font = { name: "Calibri", size: at === 2 ? 13 : 12, bold: at >= 2, ...(at === 3 ? { color: { argb: COLOURS[categories.indexOf(l.category) % COLOURS.length]! } } : {}) };
      if (i % 2) cell.fill = fill("FFF6F8FB");
    });
  });
  if (leads.length) ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3 + leads.length, column: 4 } };
  return Buffer.from(await wb.xlsx.writeBuffer());
}
