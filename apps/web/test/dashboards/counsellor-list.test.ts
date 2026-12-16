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
    expect(lists.map(l => [l.category, l.phone])).toEqual([["Callback", "90000 00002"], ["Wants a person", "90000 00005"]]);
  });
  it("leaves out those already with the school, and writes only name, number and category, never as a formula", async () => {
    const already: Bucket = { key: "o:Already a Sloka student", label: "Already a Sloka student", group: "act", count: 0 };
    const leads = pickLeads([{ buckets: [...buckets, already], people: [person("+919000000001", "o:Callback", 10, { name: "=1+1" }), person("+919000000002", already.key, 10)] }]);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await counsellorWorkbook(leads, "School") as unknown as ArrayBuffer);
    const ws = wb.getWorksheet("Call list")!;
    expect((ws.getRow(3).values as string[]).slice(1)).toEqual(["No.", "Name", "Phone", "Category"]);
    expect((ws.getRow(4).values as unknown[]).slice(1)).toEqual([1, "=1+1", "90000 00001", "Callback"]);
    expect(ws.getRow(4).getCell(2).type).toBe(ExcelJS.ValueType.String);
    expect(ws.actualRowCount).toBe(4);
  });
});
