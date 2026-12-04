import { pool } from "@/lib/db";
import { list, paging, withApi } from "@/lib/api/v1";
import { branchCond } from "@/lib/auth/branch";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = (req: Request) => withApi(req, async (auth, r) => {
  const p = paging(new URL(r.url));
  const params: unknown[] = [auth.tenantId];
  const bc = branchCond(auth.branchIds, "a.branch_id", params);
  params.push(p.limit, p.offset);
  const rows = (await pool.query(`select a.id, a.name, a.description, a.status, a.current_version, a.created_at, p.slug as product
    from agents a join products p on p.id=a.product_id where a.tenant_id=$1 and ${bc} order by a.created_at desc, a.id limit $${params.length - 1} offset $${params.length}`, params)).rows;
  return list(rows.map(x => ({ id: x.id, name: x.name, description: x.description, status: x.status, product: x.product, current_version: x.current_version, created_at: x.created_at })), p);
});
