import { UserError, assertWrite, audit, isUuid, num, type Ctx, type Db } from "../campaigns/common";
import { normalizeTags } from "./mapping";

export interface ListRow { id: string; name: string; tags: string[]; created_at: Date; contacts: number }
export interface ContactRow { id: string; name: string; phone: string; custom: Record<string, string>; tags: string[]; created_at: Date }

export async function listsWithCounts(db: Db, tenantId: string): Promise<ListRow[]> {
  const rows = (await db.query(`select l.id, l.name, l.tags, l.created_at, count(c.id)::int as contacts
    from contact_lists l left join contacts c on c.list_id=l.id and c.tenant_id=l.tenant_id
    where l.tenant_id=$1 group by l.id order by l.created_at desc`, [tenantId])).rows;
  return rows as ListRow[];
}

export async function getList(db: Db, tenantId: string, id: string): Promise<ListRow | null> {
  if (!isUuid(id)) return null;
  const r = (await db.query(`select l.id, l.name, l.tags, l.created_at, (select count(*)::int from contacts c where c.list_id=l.id) as contacts
    from contact_lists l where l.id=$1 and l.tenant_id=$2`, [id, tenantId])).rows[0];
  return (r as ListRow) ?? null;
}

export async function createList(db: Db, ctx: Ctx, name: string, tags: string[] = []): Promise<string> {
  assertWrite(ctx);
  if (!name.trim()) throw new UserError("Please enter a list name.");
  const r = await db.query("insert into contact_lists(tenant_id,name,tags) values ($1,$2,$3) returning id", [ctx.tenantId, name.trim().slice(0, 120), normalizeTags(tags)]);
  return r.rows[0].id;
}

export async function updateList(db: Db, ctx: Ctx, id: string, name: string, tags: string[]): Promise<void> {
  assertWrite(ctx);
  if (!name.trim()) throw new UserError("Please enter a list name.");
  const r = await db.query("update contact_lists set name=$3, tags=$4 where id=$1 and tenant_id=$2", [id, ctx.tenantId, name.trim().slice(0, 120), normalizeTags(tags)]);
  if (!r.rowCount) throw new UserError("That contact list was not found.");
}

export async function deleteList(db: Db, ctx: Ctx, id: string): Promise<void> {
  assertWrite(ctx);
  const used = num((await db.query("select count(*) n from campaigns where list_id=$1 and tenant_id=$2", [id, ctx.tenantId])).rows[0].n);
  if (used > 0) throw new UserError(`This list is used by ${used} campaign${used === 1 ? "" : "s"}, so it cannot be deleted. Remove or archive those campaigns first.`);
  const r = await db.query("delete from contact_lists where id=$1 and tenant_id=$2", [id, ctx.tenantId]);
  if (!r.rowCount) throw new UserError("That contact list was not found.");
  await audit(db, ctx, "contacts.list_delete", "contact_list", id);
}

export interface ContactQuery { listId: string; q?: string; tag?: string; page?: number; pageSize?: number }
export async function listContacts(db: Db, tenantId: string, f: ContactQuery): Promise<{ rows: ContactRow[]; total: number }> {
  const pageSize = Math.min(Math.max(f.pageSize ?? 50, 1), 200);
  const offset = (Math.max(f.page ?? 1, 1) - 1) * pageSize;
  const params: unknown[] = [tenantId, f.listId]; const where = ["tenant_id=$1", "list_id=$2"];
  if (f.q?.trim()) { params.push(`%${f.q.trim().replace(/[%_\\]/g, m => "\\" + m)}%`); where.push(`(name ilike $${params.length} or phone like $${params.length})`); }
  if (f.tag) { params.push(f.tag.toLowerCase()); where.push(`$${params.length} = any(tags)`); }
  const w = where.join(" and ");
  const total = num((await db.query(`select count(*) n from contacts where ${w}`, params)).rows[0].n);
  const rows = (await db.query(`select id,name,phone,custom,tags,created_at from contacts where ${w} order by created_at, name limit ${pageSize} offset ${offset}`, params)).rows as ContactRow[];
  return { rows, total };
}

/** Segments are simply tags: distinct contact tags in a list with how many contacts carry each. */
export async function listSegments(db: Db, tenantId: string, listId: string): Promise<{ tag: string; contacts: number }[]> {
  return (await db.query(`select t as tag, count(*)::int as contacts from contacts c, unnest(c.tags) t
    where c.tenant_id=$1 and c.list_id=$2 group by t order by t`, [tenantId, listId])).rows;
}

/** Segments for every list at once: listId -> tags. Used by the campaign wizard. */
export async function segmentsByList(db: Db, tenantId: string): Promise<Record<string, string[]>> {
  const rows = (await db.query(`select c.list_id, t as tag from contacts c, unnest(c.tags) t where c.tenant_id=$1 group by c.list_id, t order by t`, [tenantId])).rows as { list_id: string; tag: string }[];
  const out: Record<string, string[]> = {};
  for (const r of rows) (out[r.list_id] ??= []).push(r.tag);
  return out;
}

export async function setContactTags(db: Db, ctx: Ctx, contactId: string, tags: string[]): Promise<void> {
  assertWrite(ctx);
  const r = await db.query("update contacts set tags=$3 where id=$1 and tenant_id=$2", [contactId, ctx.tenantId, normalizeTags(tags)]);
  if (!r.rowCount) throw new UserError("That contact was not found.");
}

export async function deleteContact(db: Db, ctx: Ctx, contactId: string): Promise<void> {
  assertWrite(ctx);
  const used = num((await db.query("select count(*) n from campaign_contacts where contact_id=$1 and tenant_id=$2", [contactId, ctx.tenantId])).rows[0].n);
  if (used > 0) throw new UserError("This contact is part of a campaign, so it cannot be deleted. You can add the number to the do-not-contact list instead.");
  const r = await db.query("delete from contacts where id=$1 and tenant_id=$2", [contactId, ctx.tenantId]);
  if (!r.rowCount) throw new UserError("That contact was not found.");
  await audit(db, ctx, "contacts.delete", "contact", contactId);
}
