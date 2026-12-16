import { familyOf, filterDnc, normalizeImport, toE164IN } from "@botbricks/core";
import { UserError, assertWrite, audit, tx, type Ctx, type Db, type Q } from "../campaigns/common";
import { mergeFamilies, normalizeTags, type MappedRow } from "./mapping";
import { listAccessible, resolveListBranch } from "./lists";

export interface SkippedRow { row: number; name: string; phone: string; reason: string }
export interface ImportPlan {
  /** rows that will be imported (phone already E.164) */
  valid: (MappedRow & { phone: string })[];
  invalid: SkippedRow[];
  duplicates: SkippedRow[];
  dncBlocked: SkippedRow[];
  /** rows that were another child of a parent already in the file, added to that parent's contact */
  folded: number;
  /** contacts that will be called about more than one child */
  withSiblings: number;
}

const REASONS: Record<string, string> = {
  "missing name": "Name is empty",
  "invalid phone": "Phone is not a valid Indian mobile number",
};

export async function loadDncSets(db: Q, tenantId: string) {
  const rows = (await db.query("select tenant_id, phone from dnc_entries where tenant_id=$1 or tenant_id is null", [tenantId])).rows as { tenant_id: string | null; phone: string }[];
  return { tenant: new Set(rows.filter(r => r.tenant_id).map(r => r.phone)), global: new Set(rows.filter(r => !r.tenant_id).map(r => r.phone)) };
}

/**
 * Pure planning step (given DNC sets): normalise to +91 E.164, flag invalid rows, de-duplicate inside the file, and
 * drop numbers on the tenant or platform do-not-contact lists. Row numbers are 2-based (row 1 is the header).
 */
export function planImportRows(rows: MappedRow[], dnc: { tenant: Set<string>; global: Set<string> }): ImportPlan {
  const index = new Map<MappedRow, number>(rows.map((r, i) => [r, i + 2]));
  // One row per child: the same parent's rows become one family before repeated numbers are looked for.
  const families = mergeFamilies(rows);
  const res = normalizeImport(families.rows);
  const skip = (row: MappedRow, reason: string): SkippedRow => ({ row: index.get(row) ?? 0, name: row.name, phone: row.phone, reason });
  const { allowed, blocked } = filterDnc(res.valid, dnc.tenant, dnc.global);
  return {
    valid: allowed as (MappedRow & { phone: string })[],
    invalid: res.invalid.map(i => skip(i.row, REASONS[i.reason] ?? i.reason)),
    duplicates: res.duplicates.map(d => skip(d, "Same number appears earlier in the file")),
    dncBlocked: blocked.map(b => ({ row: 0, name: b.name, phone: b.phone, reason: "On a do-not-contact list" })),
    folded: families.folded,
    withSiblings: (allowed as MappedRow[]).filter(r => familyOf(r as unknown as Record<string, string>).length > 1).length,
  };
}

export async function planImport(db: Q, tenantId: string, rows: MappedRow[]): Promise<ImportPlan> {
  return planImportRows(rows, await loadDncSets(db, tenantId));
}

export interface ImportSummary {
  listId: string; imported: number; alreadyInList: number;
  invalid: SkippedRow[]; duplicates: SkippedRow[]; dncBlocked: SkippedRow[]; folded: number; withSiblings: number;
}
export interface ImportInput { listId?: string; newListName?: string; branchId?: string | null; listTags?: string[]; contactTags?: string[]; rows: MappedRow[] }

/** Split a mapped row into the stored `custom` object and its tags. */
function customOf(r: MappedRow): Record<string, string> {
  const c: Record<string, string> = {};
  for (const [k, v] of Object.entries(r)) if (k !== "name" && k !== "phone" && k !== "__tags" && typeof v === "string" && v) c[k] = v;
  return c;
}

export async function importContacts(db: Db, ctx: Ctx, input: ImportInput): Promise<ImportSummary> {
  assertWrite(ctx);
  if (!input.rows.length) throw new UserError("There are no rows to import.");
  const plan = await planImport(db, ctx.tenantId, input.rows);
  const batchTags = normalizeTags(input.contactTags);

  return tx(db, async c => {
    let listId = input.listId;
    if (listId) {
      if (!(await listAccessible(c, ctx.tenantId, listId, ctx.branchIds))) throw new UserError("That contact list was not found.");
    } else {
      const name = (input.newListName ?? "").trim();
      if (!name) throw new UserError("Give the new list a name, or choose an existing list.");
      const branch = await resolveListBranch(c, ctx, input.branchId);
      listId = (await c.query("insert into contact_lists(tenant_id,name,tags,branch_id) values ($1,$2,$3,$4) returning id", [ctx.tenantId, name.slice(0, 120), normalizeTags(input.listTags), branch])).rows[0].id as string;
    }
    let imported = 0;
    for (let i = 0; i < plan.valid.length; i += 1000) {
      const chunk = plan.valid.slice(i, i + 1000);
      const r = await c.query(
        `insert into contacts(tenant_id,list_id,name,phone,custom,tags)
         select $1,$2,n,p,cu::jsonb,coalesce(string_to_array(nullif(tg,''),'|'),'{}')
         from unnest($3::text[],$4::text[],$5::text[],$6::text[]) as t(n,p,cu,tg)
         on conflict (list_id, phone) do nothing`,
        [ctx.tenantId, listId, chunk.map(r => r.name.slice(0, 200)), chunk.map(r => r.phone), chunk.map(r => JSON.stringify(customOf(r))),
         chunk.map(r => normalizeTags([...batchTags, ...normalizeTags(r.__tags)]).join("|"))]);
      imported += r.rowCount ?? 0;
    }
    const alreadyInList = plan.valid.length - imported;
    await audit(c, ctx, "contacts.import", "contact_list", listId, { imported, invalid: plan.invalid.length, duplicates: plan.duplicates.length, dnc: plan.dncBlocked.length, alreadyInList, folded: plan.folded, withSiblings: plan.withSiblings });
    return { listId: listId!, imported, alreadyInList, invalid: plan.invalid, duplicates: plan.duplicates, dncBlocked: plan.dncBlocked, folded: plan.folded, withSiblings: plan.withSiblings };
  });
}

/** Add a single contact by hand (same rules as import). */
export async function addContact(db: Db, ctx: Ctx, listId: string, name: string, phoneRaw: string, tags: string[] = []): Promise<void> {
  assertWrite(ctx);
  const phone = toE164IN(phoneRaw);
  if (!name.trim()) throw new UserError("Please enter a name.");
  if (!phone) throw new UserError("That is not a valid Indian mobile number. Use 10 digits starting with 6-9, or +91 followed by 10 digits.");
  const dnc = await loadDncSets(db, ctx.tenantId);
  if (dnc.tenant.has(phone) || dnc.global.has(phone)) throw new UserError("This number is on a do-not-contact list and cannot be added.");
  if (!(await listAccessible(db, ctx.tenantId, listId, ctx.branchIds))) throw new UserError("That contact list was not found.");
  const r = await db.query("insert into contacts(tenant_id,list_id,name,phone,tags) values ($1,$2,$3,$4,$5) on conflict (list_id, phone) do nothing", [ctx.tenantId, listId, name.trim().slice(0, 200), phone, normalizeTags(tags)]);
  if (!r.rowCount) throw new UserError("This number is already in the list.");
}
