import ExcelJS from "exceljs";
import type { BranchIds } from "../auth/branch";
import type { Q } from "../campaigns/common";
import { getCampaign } from "../campaigns/service";
import { loadPeople, timeOrder, type Bucket, type Person } from "./buckets";

/**
 * The call list handed to counsellors who do not use the dashboard: one Excel tab per follow-up list
 * (call back, wants a person, send the link...), with the number to ring and what was said on the call.
 */
export interface Turn { role: string; text: string }
export interface Lead {
  name: string; phone: string; whatsapp: string; when: string; callTime: string | null; klass: string; campus: string;
  summary: string; chat: Turn[]; lastCall: Date | null; callId: string | null;
}
export interface LeadList { label: string; leads: Lead[] }
export interface Loaded { people: Person[]; buckets: Bucket[] }

const last10 = (phone: string) => phone.replace(/\D/g, "").slice(-10);
const phoneText = (phone: string) => /^\+?91\d{10}$/.test(phone.replace(/[\s-]/g, "")) ? `${last10(phone).slice(0, 5)} ${last10(phone).slice(5)}` : phone;
const ist = (at: Date) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true }).format(at);

function lead(p: Person): Lead {
  const other = p.values.whatsapp_number ?? "";
  return {
    name: p.name, phone: phoneText(p.phone),
    whatsapp: last10(other).length === 10 && last10(other) !== last10(p.phone) ? phoneText(other) : "",
    when: [p.callbackTime ? `They said: ${p.callbackTime}` : "", p.nextCallAt ? `The AI also calls again ${ist(p.nextCallAt)}` : ""].filter(Boolean).join("\n"),
    callTime: p.callbackTime,
    klass: p.values.child_class || p.details.class || p.details.stage || "",
    campus: p.values.campus || p.details.branch || "",
    summary: p.summary ?? "", chat: [], lastCall: p.callAt, callId: p.callId,
  };
}

/**
 * One row per phone number: the latest real answer decides. Someone who later said no, asked us to stop, or was already
 * ticked off is left out; a later unanswered call changes nothing.
 */
export function pickLeads(campaigns: Loaded[]): LeadList[] {
  const latest = new Map<string, { p: Person; bucket: Bucket }>();
  const blocked = new Set<string>(), labels: string[] = [];
  for (const { people, buckets } of campaigns) {
    for (const b of buckets) if (b.group === "act" && !labels.includes(b.label)) labels.push(b.label);
    const byKey = new Map(buckets.map(b => [b.key, b]));
    for (const p of people) {
      const bucket = byKey.get(p.bucket), phone = last10(p.phone);
      if (p.onDncList || p.bucket === "dnc") blocked.add(phone);
      if (!bucket || bucket.group === "open") continue;
      const had = latest.get(phone);
      if (!had || (p.callAt?.getTime() ?? 0) > (had.p.callAt?.getTime() ?? 0)) latest.set(phone, { p, bucket });
    }
  }
  const waiting = [...latest].filter(([phone, v]) => !blocked.has(phone) && v.bucket.group === "act" && !v.p.actioned).map(([, v]) => v);
  return labels.map(label => ({
    label,
    // Callbacks in the order of the time they asked for; the rest newest first.
    leads: waiting.filter(v => v.bucket.label === label).map(v => lead(v.p))
      .sort((a, b) => timeOrder(a.callTime) - timeOrder(b.callTime) || (b.lastCall?.getTime() ?? 0) - (a.lastCall?.getTime() ?? 0)),
  })).filter(l => l.leads.length);
}

/** One campaign's lists, with the chat of the call behind each result. Null when the member may not see that campaign. */
export async function loadLeadLists(db: Q, tenantId: string, campaignId: string, branchIds?: BranchIds): Promise<{ campaign: string; lists: LeadList[] } | null> {
  const c = await getCampaign(db, tenantId, campaignId, branchIds);
  if (!c) return null;
  const lists = pickLeads([await loadPeople(db, tenantId, c, branchIds)]);
  const calls = lists.flatMap(l => l.leads.flatMap(x => x.callId ? [x.callId] : []));
  const rows = (await db.query("select conversation_id, turns from transcripts where tenant_id=$1 and conversation_id = any($2::uuid[])", [tenantId, calls])).rows;
  const chats = new Map<string, Turn[]>(rows.map(r => [r.conversation_id as string, (r.turns ?? []) as Turn[]]));
  for (const l of lists) for (const x of l.leads) x.chat = (x.callId && chats.get(x.callId)) || [];
  return { campaign: String(c.name), lists };
}

/* ---------- the workbook ---------- */

const COLOURS = ["FFB45309", "FF1D4ED8", "FF047857", "FF6D28D9", "FFBE123C", "FF0F766E"];
const CELL_LIMIT = 32000, CHAT_WIDTH = 75, SUMMARY_WIDTH = 42, LINE = 15, TALLEST = 240;
const thin = { style: "thin" as const, color: { argb: "FFD7DCE3" } };
const fill = (argb: string) => ({ type: "pattern" as const, pattern: "solid" as const, fgColor: { argb } });

function chatText(chat: Turn[]): ExcelJS.CellRichTextValue {
  const runs: ExcelJS.RichText[] = [];
  let length = 0;
  for (const t of chat) {
    const text = t.text.replace(/\s+/g, " ").trim();
    if (!text) continue;
    if ((length += text.length + 10) > CELL_LIMIT) break;
    const parent = t.role === "user";
    runs.push({ text: `${runs.length ? "\n" : ""}${parent ? "Parent" : "Agent"}: `, font: { name: "Calibri", size: 10, bold: true, color: { argb: parent ? "FF0B3D91" : "FF6B7280" } } });
    runs.push({ text, font: { name: "Calibri", size: 10, bold: parent, color: { argb: parent ? "FF111827" : "FF6B7280" } } });
  }
  return { richText: runs.length ? runs : [{ text: "No chat saved for this call." }] };
}

const linesOf = (text: string, width: number) => text.split("\n").reduce((n, line) => n + Math.max(1, Math.ceil(line.length / width)), 0);

type Column = { head: string; width: number; value: (l: Lead, i: number) => string | number | ExcelJS.CellRichTextValue; optional?: (l: Lead) => string };
const COLUMNS: Column[] = [
  { head: "No.", width: 6, value: (_, i) => i + 1 },
  { head: "Name", width: 24, value: l => l.name },
  { head: "Phone", width: 17, value: l => l.phone },
  { head: "Other WhatsApp number", width: 17, value: l => l.whatsapp, optional: l => l.whatsapp },
  { head: "When to call", width: 22, value: l => l.when, optional: l => l.when },
  { head: "Child's class", width: 10, value: l => l.klass, optional: l => l.klass },
  { head: "Campus", width: 14, value: l => l.campus, optional: l => l.campus },
  { head: "What happened", width: SUMMARY_WIDTH, value: l => l.summary },
  { head: "Full chat", width: CHAT_WIDTH, value: l => chatText(l.chat) },
  { head: "AI called on", width: 15, value: l => l.lastCall ? ist(l.lastCall) : "" },
  { head: "Call status", width: 18, value: () => "" },
  { head: "Counsellor notes", width: 34, value: () => "" },
];
const STATUSES = ["Spoke - coming", "Spoke - thinking", "Spoke - not coming", "Link sent", "No answer", "Call again later", "Wrong number"];

const sheetName = (label: string, used: string[]) => {
  const base = label.replace(/[\[\]:*?/\\]/g, " ").trim().slice(0, 28) || "List";
  let name = base;
  for (let n = 2; used.includes(name.toLowerCase()); n++) name = `${base} ${n}`;
  used.push(name.toLowerCase());
  return name;
};

export async function counsellorWorkbook(lists: LeadList[], business: string, now = new Date()): Promise<Buffer> {
  const wb = new ExcelJS.Workbook(), used: string[] = [];
  const made = `${business} · list made ${ist(now)}. After each call, choose a Call status and write your notes.`;
  for (const [n, list] of (lists.length ? lists : [{ label: "Nobody to call", leads: [] }]).entries()) {
    const colour = COLOURS[n % COLOURS.length]!;
    const columns = COLUMNS.filter(c => !c.optional || list.leads.some(l => c.optional!(l)));
    const ws = wb.addWorksheet(sheetName(list.label, used), {
      properties: { tabColor: { argb: colour } },
      views: [{ state: "frozen", xSplit: 3, ySplit: 3, showGridLines: false }],
      pageSetup: { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: "3:3", margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 } },
    });
    columns.forEach((c, i) => { ws.getColumn(i + 1).width = c.width; });
    const title = ws.getCell("A1");
    title.value = `${list.label}  ·  ${list.leads.length} to call`;
    title.font = { name: "Calibri", size: 16, bold: true, color: { argb: colour } };
    ws.getRow(1).height = 26;
    ws.getCell("A2").value = made;
    ws.getCell("A2").font = { name: "Calibri", size: 10, color: { argb: "FF6B7280" } };
    const head = ws.getRow(3);
    head.height = 30;
    columns.forEach((c, i) => {
      const cell = head.getCell(i + 1);
      cell.value = c.head;
      cell.font = { name: "Calibri", size: 11, bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = fill(colour);
      cell.alignment = { vertical: "middle", wrapText: true };
    });
    list.leads.forEach((l, i) => {
      const row = ws.getRow(4 + i);
      columns.forEach((c, at) => {
        const cell = row.getCell(at + 1);
        cell.value = c.value(l, i);
        cell.alignment = { vertical: "top", wrapText: true };
        cell.border = { bottom: thin, right: thin };
        if (c.head !== "Full chat") cell.font = { name: "Calibri", size: c.head === "Phone" ? 13 : 11, bold: c.head === "Phone" || c.head === "Name" };
        if (c.head === "Call status" || c.head === "Counsellor notes") cell.fill = fill("FFFFFBEB");
        else if (i % 2) cell.fill = fill("FFF6F8FB");
        if (c.head === "Call status") cell.dataValidation = { type: "list", allowBlank: true, formulae: [`"${STATUSES.join(",")}"`] };
      });
      const tall = Math.max(linesOf(l.chat.map(t => `Parent: ${t.text}`).join("\n"), CHAT_WIDTH), linesOf(l.summary, SUMMARY_WIDTH), 3);
      row.height = Math.min(TALLEST, tall * LINE);
    });
    if (list.leads.length) ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3 + list.leads.length, column: columns.length } };
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
