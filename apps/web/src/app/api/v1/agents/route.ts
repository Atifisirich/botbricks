import { pool } from "@/lib/db";
import { list, paging, withApi } from "@/lib/api/v1";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = (req: Request) => withApi(req, async (auth, r) => {
  const p = paging(new URL(r.url));
  const rows = (await pool.query(`select a.id, a.name, a.description, a.status, a.current_version, a.created_at, p.slug as product
    from agents a join products p on p.id=a.product_id where a.tenant_id=$1 order by a.created_at desc, a.id limit $2 offset $3`, [auth.tenantId, p.limit, p.offset])).rows;
  return list(rows.map(x => ({ id: x.id, name: x.name, description: x.description, status: x.status, product: x.product, current_version: x.current_version, created_at: x.created_at })), p);
});
