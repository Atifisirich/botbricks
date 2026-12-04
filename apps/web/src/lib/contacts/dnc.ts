import { toE164IN } from "@botbricks/core";
import { UserError, assertWrite, audit, num, type Ctx, type Db } from "../campaigns/common";

export interface DncRow { id: string; phone: string; reason: string | null; created_at: Date }

function pageOf(page?: number, size = 50) { const s = Math.min(Math.max(size, 1), 200); return { limit: s, offset: (Math.max(page ?? 1, 1) - 1) * s }; }
const like = (q: string) => `%${q.trim().replace(/[%_\\]/g, m => "\\" + m)}%`;

export async function listTenantDnc(db: Db, tenantId: string, o: { q?: string; page?: number } = {}): Promise<{ rows: DncRow[]; total: number }> {
  const { limit, offset } = pageOf(o.page);
  const params: unknown[] = [tenantId]; let w = "tenant_id=$1";
  if (o.q?.trim()) { params.push(like(o.q)); w += ` and phone like $2`; }
  const total = num((await db.query(`select count(*) n from dnc_entries where ${w}`, params)).rows[0].n);
  const rows = (await db.query(`select id,phone,reason,created_at from dnc_entries where ${w} order by created_at desc limit ${limit} offset ${offset}`, params)).rows as DncRow[];
  return { rows, total };
}

/** The platform-wide list. Tenants may only read it. Numbers are shown partly masked. */
export async function listGlobalDnc(db: Db, o: { q?: string; page?: number } = {}): Promise<{ rows: DncRow[]; total: number }> {
  const { limit, offset } = pageOf(o.page);
  const params: unknown[] = []; let w = "tenant_id is null";
  if (o.q?.trim()) { params.push(like(o.q)); w += " and phone like $1"; }
  const total = num((await db.query(`select count(*) n from dnc_entries where ${w}`, params)).rows[0].n);
  const rows = (await db.query(`select id,phone,reason,created_at from dnc_entries where ${w} order by created_at desc limit ${limit} offset ${offset}`, params)).rows as DncRow[];
  return { rows, total };
}

export const maskPhone = (p: string) => p.length > 6 ? `${p.slice(0, 5)}${"•".repeat(p.length - 7)}${p.slice(-2)}` : p;

export interface AddDncResult { added: number; alreadyListed: number; invalid: string[] }
/** Add many numbers (one per line or comma separated). Always writes to THIS tenant's list. */
export async function addDnc(db: Db, ctx: Ctx, raw: string, reason?: string): Promise<AddDncResult> {
  assertWrite(ctx);
  const parts = raw.split(/[\n,;]+/).map(s => s.trim()).filter(Boolean);
  if (!parts.length) throw new UserError("Enter at least one phone number.");
  if (parts.length > 5000) throw new UserError("Please add at most 5,000 numbers at a time.");
  const valid = new Set<string>(); const invalid: string[] = [];
  for (const p of parts) { const e = toE164IN(p); if (e) valid.add(e); else invalid.push(p); }
  let added = 0;
  if (valid.size) {
    const r = await db.query(`insert into dnc_entries(tenant_id,phone,reason) select $1, p, $3 from unnest($2::text[]) p
      on conflict (coalesce(tenant_id,'00000000-0000-0000-0000-000000000000'::uuid), phone) do nothing`, [ctx.tenantId, [...valid], reason?.trim().slice(0, 200) || "added by user"]);
    added = r.rowCount ?? 0;
    if (added) await audit(db, ctx, "dnc.add", "dnc", null, { added });
  }
  return { added, alreadyListed: valid.size - added, invalid };
}

/** Removes only this tenant's own entry; global entries can never be removed here. */
export async function removeDnc(db: Db, ctx: Ctx, id: string): Promise<void> {
  assertWrite(ctx);
  const r = await db.query("delete from dnc_entries where id=$1 and tenant_id=$2", [id, ctx.tenantId]);
  if (!r.rowCount) throw new UserError("That entry was not found, or it is on the platform-wide list, which you cannot change.");
  await audit(db, ctx, "dnc.remove", "dnc", id);
}
