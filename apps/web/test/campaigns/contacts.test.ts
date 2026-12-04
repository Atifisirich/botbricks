import { afterAll, describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { parseCsv, parseUpload, parseXlsx } from "../../src/lib/contacts/parse";
import { applyMapping, guessMapping, normalizeTags, toVariableKey, validateMapping } from "../../src/lib/contacts/mapping";
import { addContact, importContacts, planImportRows } from "../../src/lib/contacts/import";
import { deleteList, getList, listContacts, listSegments, listsWithCounts } from "../../src/lib/contacts/lists";
import { addDnc, listGlobalDnc, listTenantDnc, maskPhone, removeDnc } from "../../src/lib/contacts/dnc";
import { UserError } from "../../src/lib/campaigns/common";
import { mkTenant, pool } from "./helpers";

afterAll(async () => { await pool.end(); });

const CSV = "﻿Name,Mobile Number,Student Name,Fee Due (₹),Tags\r\nAsha,98765 43210,Ravi,5000,\"vip, hyderabad\"\r\nBala,+91 9876543211,Sita,6000,\r\nAsha again,09876543210,Ravi,5000,\r\n,9876543212,x,1,\r\nCarl,12345,y,2,\r\n,,,,\r\n";

describe("parsing and column mapping", () => {
  it("parses CSV (BOM, quotes, blank rows) and guesses the mapping", () => {
    const s = parseCsv(CSV);
    expect(s.headers).toEqual(["Name", "Mobile Number", "Student Name", "Fee Due (₹)", "Tags"]);
    expect(s.rows).toHaveLength(5);
    const m = guessMapping(s.headers);
    expect(m.name).toBe("Name"); expect(m.phone).toBe("Mobile Number"); expect(m.tags).toBe("Tags");
    expect(m.custom).toEqual({ "Student Name": "student_name", "Fee Due (₹)": "fee_due" });
    expect(validateMapping(m, s.headers)).toEqual([]);
  });
  it("makes duplicate/blank headers unique", () => {
    const s = parseCsv("Name,Phone,Name,\nA,9876543210,B,C\n");
    expect(s.headers).toEqual(["Name", "Phone", "Name (2)", "Column 4"]);
  });
  it("reads XLSX, including numeric phone cells", async () => {
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet("S");
    ws.addRow(["Name", "Phone", "Grade"]); ws.addRow(["Asha", 9876543210, "5"]); ws.addRow(["Bala", "98765 43211", "6"]);
    const buf = new Uint8Array(await wb.xlsx.writeBuffer());
    const s = await parseUpload("list.xlsx", buf);
    expect(s.rows).toEqual([{ Name: "Asha", Phone: "9876543210", Grade: "5" }, { Name: "Bala", Phone: "98765 43211", Grade: "6" }]);
    expect((await parseXlsx(buf)).headers).toHaveLength(3);
  });
  it("rejects unsupported/empty/huge files with plain messages", async () => {
    await expect(parseUpload("a.pdf", new Uint8Array([1]))).rejects.toThrow(/\.csv or \.xlsx/);
    await expect(parseUpload("a.xls", new Uint8Array([1]))).rejects.toThrow(/\.xlsx or \.csv/);
    await expect(parseUpload("a.csv", new Uint8Array())).rejects.toThrow(/empty/);
    await expect(parseUpload("a.xlsx", new Uint8Array([1, 2, 3]))).rejects.toThrow(UserError);
  });
  it("validates mappings and builds safe variable keys", () => {
    expect(validateMapping({ name: "", phone: "P", custom: {} }, ["P"])[0]).toMatch(/name/);
    expect(validateMapping({ name: "A", phone: "A", custom: {} }, ["A"])[0]).toMatch(/cannot be the same/);
    expect(validateMapping({ name: "A", phone: "B", custom: { C: "phone" } }, ["A", "B", "C"])[0]).toMatch(/reserved/);
    expect(validateMapping({ name: "A", phone: "B", custom: { C: "x", D: "x" } }, ["A", "B", "C", "D"])[0]).toMatch(/Two columns/);
    expect(toVariableKey("Fee Due (₹)")).toBe("fee_due"); expect(toVariableKey("1st term")).toBe("f_1st_term"); expect(toVariableKey("  ")).toBe("field");
    expect(normalizeTags(" VIP, vip ,Hyderabad ,")).toEqual(["vip", "hyderabad"]);
  });
});

describe("import planning: normalisation, dedupe, DNC", () => {
  const dnc = { tenant: new Set(["+919876543211"]), global: new Set(["+919000000009"]) };
  it("normalises to +91, flags invalid, dedupes, and drops tenant+global DNC", () => {
    const s = parseCsv(CSV); const rows = applyMapping(s.rows, guessMapping(s.headers));
    const plan = planImportRows(rows, dnc);
    expect(plan.valid.map(v => v.phone)).toEqual(["+919876543210"]);        // Asha; Bala is on tenant DNC
    expect(plan.dncBlocked.map(v => v.phone)).toEqual(["+919876543211"]);
    expect(plan.duplicates).toHaveLength(1); expect(plan.duplicates[0]!.row).toBe(4); // 3rd data row (row 1 = header)
    expect(plan.invalid.map(i => [i.row, i.reason])).toEqual([[5, "Name is empty"], [6, "Phone is not a valid Indian mobile number"]]);
    expect(plan.valid[0]!.student_name).toBe("Ravi"); expect(plan.valid[0]!.fee_due).toBe("5000");
  });
  it("blocks a global DNC number", () => {
    const plan = planImportRows([{ name: "G", phone: "9000000009", __tags: "" }], dnc);
    expect(plan.valid).toHaveLength(0); expect(plan.dncBlocked[0]!.reason).toMatch(/do-not-contact/);
  });
});

describe("importContacts (database)", () => {
  it("creates a list, stores custom fields and tags, skips DNC, and reports honestly", async () => {
    const s = await mkTenant();
    await pool.query("insert into dnc_entries(tenant_id,phone) values ($1,'+919876543211')", [s.t]);
    await pool.query("insert into dnc_entries(tenant_id,phone) values (null,'+919000000009') on conflict do nothing");
    const sheet = parseCsv(CSV + "Gina,9000000009,z,3,\r\n");
    const rows = applyMapping(sheet.rows, guessMapping(sheet.headers));
    const r = await importContacts(pool, s.admin, { newListName: "Class 5", rows, contactTags: ["Class 5"], listTags: ["fees"] });
    expect(r.imported).toBe(1); expect(r.dncBlocked).toHaveLength(2); expect(r.duplicates).toHaveLength(1); expect(r.invalid).toHaveLength(2);
    const c = (await listContacts(pool, s.t, { listId: r.listId })).rows;
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ name: "Asha", phone: "+919876543210", custom: { student_name: "Ravi", fee_due: "5000" }, tags: ["class 5", "vip", "hyderabad"] });
    expect((await getList(pool, s.t, r.listId))?.tags).toEqual(["fees"]);
    // importing the same file again into the same list: nothing new, reported as already in list
    const again = await importContacts(pool, s.admin, { listId: r.listId, rows });
    expect(again.imported).toBe(0); expect(again.alreadyInList).toBe(1);
    expect(await listSegments(pool, s.t, r.listId)).toEqual([{ tag: "class 5", contacts: 1 }, { tag: "hyderabad", contacts: 1 }, { tag: "vip", contacts: 1 }]);
    expect((await listContacts(pool, s.t, { listId: r.listId, tag: "vip" })).total).toBe(1);
    expect((await listContacts(pool, s.t, { listId: r.listId, q: "asha" })).total).toBe(1);
    expect((await listContacts(pool, s.t, { listId: r.listId, q: "zzz" })).total).toBe(0);
  });
  it("enforces roles and tenant scope", async () => {
    const a = await mkTenant(), b = await mkTenant();
    const rows = [{ name: "X", phone: "9876500000", __tags: "" }];
    await expect(importContacts(pool, a.viewer, { newListName: "n", rows })).rejects.toThrow(/read-only/);
    const own = await importContacts(pool, a.manager, { newListName: "mine", rows });
    // tenant B cannot import into tenant A's list, nor see it
    await expect(importContacts(pool, b.admin, { listId: own.listId, rows })).rejects.toThrow(/not found/);
    expect(await getList(pool, b.t, own.listId)).toBeNull();
    expect((await listsWithCounts(pool, b.t))).toHaveLength(0);
    expect((await listContacts(pool, b.t, { listId: own.listId })).total).toBe(0);
    await expect(deleteList(pool, b.admin, own.listId)).rejects.toThrow(/not found/);
    expect(await getList(pool, a.t, own.listId)).not.toBeNull();
  });
  it("addContact applies the same rules; deleteList refuses when a campaign uses it", async () => {
    const s = await mkTenant();
    const { listId } = await importContacts(pool, s.admin, { newListName: "L", rows: [{ name: "A", phone: "9876500001", __tags: "" }] });
    await addContact(pool, s.admin, listId, "B", "+91 98765 00002");
    await expect(addContact(pool, s.admin, listId, "B", "9876500002")).rejects.toThrow(/already/);
    await expect(addContact(pool, s.admin, listId, "B", "123")).rejects.toThrow(/valid Indian/);
    await pool.query("insert into dnc_entries(tenant_id,phone) values ($1,'+919876500003')", [s.t]);
    await expect(addContact(pool, s.admin, listId, "C", "9876500003")).rejects.toThrow(/do-not-contact/);
    await pool.query("insert into campaigns(tenant_id,agent_id,agent_version,list_id,name) values ($1,$2,1,$3,'c')", [s.t, s.agent, listId]);
    await expect(deleteList(pool, s.admin, listId)).rejects.toThrow(/used by 1 campaign/);
  });
});

describe("do-not-contact management", () => {
  it("adds, dedupes, flags invalid, removes only own entries, hides nothing across tenants", async () => {
    const a = await mkTenant(), b = await mkTenant();
    const r = await addDnc(pool, a.manager, "9876500010\n+91 98765 00011, 9876500010, 123");
    expect(r).toMatchObject({ added: 2, alreadyListed: 0, invalid: ["123"] });
    expect((await addDnc(pool, a.admin, "9876500010")).alreadyListed).toBe(1);
    const mine = await listTenantDnc(pool, a.t);
    expect(mine.total).toBe(2);
    expect((await listTenantDnc(pool, b.t)).total).toBe(0);
    await expect(addDnc(pool, a.viewer, "9876500012")).rejects.toThrow(/read-only/);
    // tenant B cannot remove tenant A's entry
    await expect(removeDnc(pool, b.admin, mine.rows[0]!.id)).rejects.toThrow(/not found/);
    // global entries are read-only for tenants
    const g = (await pool.query("insert into dnc_entries(tenant_id,phone,reason) values (null,'+919000000777','regulator') on conflict do nothing returning id")).rows[0]
      ?? (await pool.query("select id from dnc_entries where tenant_id is null and phone='+919000000777'")).rows[0];
    await expect(removeDnc(pool, a.admin, g.id)).rejects.toThrow(/platform-wide/);
    expect((await listGlobalDnc(pool)).rows.some(x => x.phone === "+919000000777")).toBe(true);
    await removeDnc(pool, a.admin, mine.rows[0]!.id);
    expect((await listTenantDnc(pool, a.t)).total).toBe(1);
    expect(maskPhone("+919876543210")).toBe("+9198••••••10");
  });
});
