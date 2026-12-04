import { toE164IN } from "@botbricks/core";
import { UserError, assertWrite, audit, num, type Ctx, type Db } from "../campaigns/common";
import { branchCond, chooseBranch, isRestricted, type BranchIds } from "../auth/branch";

export interface DncRow { id: string; phone: string; reason: string | null; created_at: Date; branch_name?: string | null }

function pageOf(page?: number, size = 50) { const s = Math.min(Math.max(size, 1), 200); return { limit: s, offset: (Math.max(page ?? 1, 1) - 1) * s }; }
const like = (q: string) => `%${q.trim().replace(/[%_\\]/g, m => "\\" + m)}%`;

/**
 * This tenant's list. A branch-restricted member sees only entries of their branches (entries with no branch are tenant-wide and hidden from them).
 * Blocking is NOT affected: imports, campaigns and the dispatcher always check every entry of the tenant.
 */
export async function listTenantDnc(db: Db, tenantId: string, o: { q?: string; page?: number; branchIds?: BranchIds } = {}): Promise<{ rows: DncRow[]; total: number }> {
  const { limit, offset } = pageOf(o.page);
  const params: unknown[] = [tenantId]; let w = "d.tenant_id=$1";
  w += ` and ${branchCond(o.branchIds, "d.branch_id", params)}`;
  if (o.q?.trim()) { params.push(like(o.q)); w += ` and d.phone like $${params.length}`; }
  const total = num((await db.query(`select count(*) n from dnc_entries d where ${w}`, params)).rows[0].n);
  const rows = (await db.query(`select d.id,d.phone,d.reason,d.created_at,b.name as branch_name from dnc_entries d left join branches b on b.id=d.branch_id and b.tenant_id=d.tenant_id
    where ${w} order by d.created_at desc limit ${limit} offset ${offset}`, params)).rows as DncRow[];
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
/**
 * Add many numbers (one per line or comma separated). Always writes to THIS tenant's list, tagged with a branch:
 * restricted members must use one of theirs (picked for them when they have one); others may leave it tenant-wide.
 */
export async function addDnc(db: Db, ctx: Ctx, raw: string, reason?: string, branchId?: string | null): Promise<AddDncResult> {
  assertWrite(ctx);
  const pick = chooseBranch(ctx.branchIds, branchId || null);
  if ("error" in pick) throw new UserError(pick.error);
  if (pick.branchId && !(await db.query("select 1 from branches where id=$1 and tenant_id=$2", [pick.branchId, ctx.tenantId])).rowCount) throw new UserError("That branch was not found.");
  const parts = raw.split(/[\n,;]+/).map(s => s.trim()).filter(Boolean);
  if (!parts.length) throw new UserError("Enter at least one phone number.");
  if (parts.length > 5000) throw new UserError("Please add at most 5,000 numbers at a time.");
  const valid = new Set<string>(); const invalid: string[] = [];
  for (const p of parts) { const e = toE164IN(p); if (e) valid.add(e); else invalid.push(p); }
  let added = 0;
  if (valid.size) {
    const r = await db.query(`insert into dnc_entries(tenant_id,phone,reason,branch_id) select $1, p, $3, $4 from unnest($2::text[]) p
      on conflict (coalesce(tenant_id,'00000000-0000-0000-0000-000000000000'::uuid), phone) do nothing`, [ctx.tenantId, [...valid], reason?.trim().slice(0, 200) || "added by user", pick.branchId]);
    added = r.rowCount ?? 0;
    if (added) await audit(db, ctx, "dnc.add", "dnc", null, { added });
  }
  return { added, alreadyListed: valid.size - added, invalid };
}

/** Removes only this tenant's own entry (restricted members: only entries of their branches); global entries can never be removed here. */
export async function removeDnc(db: Db, ctx: Ctx, id: string): Promise<void> {
  assertWrite(ctx);
  const params: unknown[] = [id, ctx.tenantId];
  const bc = branchCond(ctx.branchIds, "branch_id", params);
  const r = await db.query(`delete from dnc_entries where id=$1 and tenant_id=$2 and ${bc}`, params);
  if (!r.rowCount) throw new UserError("That entry was not found, or it is on the platform-wide list, which you cannot change.");
  await audit(db, ctx, "dnc.remove", "dnc", id);
}
