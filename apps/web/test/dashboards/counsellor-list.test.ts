import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import type { Bucket, Person } from "../../src/lib/dashboards/buckets";
import { counsellorWorkbook, pickLeads } from "../../src/lib/dashboards/counsellor-list";

const buckets: Bucket[] = [
  { key: "o:Callback", label: "Callback", group: "act", count: 0 }, { key: "o:Wants a person", label: "Wants a person", group: "act", count: 0 },
  { key: "o:Not interested", label: "Not interested", group: "no", count: 0 }, { key: "unreached", label: "Not reached", group: "open", count: 0 },
];
const person = (phone: string, bucket: string, day: number, over: Partial<Person> = {}): Person => ({
  name: `Parent ${phone.slice(-2)}`, phone, bucket, callAt: new Date(Date.UTC(2026, 11, day)), callId: `c${day}`, details: {}, values: {}, summary: "s",
  actioned: false, onDncList: false, nextCallAt: null, callbackTime: null, ...over,
} as Person);

describe("counsellor call list", () => {
  it("keeps one row per number, the latest answer deciding, and leaves out closed, ticked and do-not-call", () => {
    const lists = pickLeads([
      { buckets, people: [person("+919000000001", "o:Callback", 10), person("+919000000002", "o:Callback", 10), person("+919000000003", "o:Callback", 10, { actioned: true }),
        person("+919000000004", "o:Wants a person", 10, { onDncList: true }), person("+919000000005", "o:Wants a person", 10)] },
      { buckets, people: [person("9000000001", "o:Not interested", 12), person("+919000000002", "unreached", 12)] },
    ]);
    expect(lists.map(l => [l.label, l.leads.map(x => x.phone)])).toEqual([["Callback", ["90000 00002"]], ["Wants a person", ["90000 00005"]]]);
  });
  it("writes a tab per list with the chat in one cell, never as a formula", async () => {
    const lists = pickLeads([{ buckets, people: [person("+919000000001", "o:Callback", 10, { name: "=1+1", callbackTime: "5 pm" })] }]);
    lists[0]!.leads[0]!.chat = [{ role: "agent", text: "నమస్కారం అండి" }, { role: "user", text: "చెప్పండి" }];
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await counsellorWorkbook(lists, "School") as unknown as ArrayBuffer);
    const ws = wb.getWorksheet("Callback")!;
    const head = (ws.getRow(3).values as string[]).slice(1);
    expect(head).toContain("Full chat");
    expect(head).not.toContain("Campus");
    expect(ws.getRow(4).getCell(2).type).toBe(ExcelJS.ValueType.String);
    const chat = ws.getRow(4).getCell(head.indexOf("Full chat") + 1).value as ExcelJS.CellRichTextValue;
    expect(chat.richText.map(r => r.text).join("")).toBe("Agent: నమస్కారం అండి\nParent: చెప్పండి");
  });
});
