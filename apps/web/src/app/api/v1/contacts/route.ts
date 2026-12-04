import { z } from "zod";
import { toE164IN } from "@botbricks/core";
import { pool } from "@/lib/db";
import { isUuid, tx } from "@/lib/campaigns/common";
import { loadDncSets } from "@/lib/contacts/import";
import { normalizeTags } from "@/lib/contacts/mapping";
import { ApiError, list, paging, uuidParam, withApi } from "@/lib/api/v1";
import { branchAllowed, branchCond, chooseBranch, isRestricted } from "@/lib/auth/branch";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const shape = (x: Record<string, any>) => ({ id: x.id, list_id: x.list_id, name: x.name, phone: x.phone, tags: x.tags, custom: x.custom, created_at: x.created_at });

export const GET = (req: Request) => withApi(req, async (auth, r) => {
  const url = new URL(r.url), p = paging(url);
  const params: unknown[] = [auth.tenantId];
  const where = ["tenant_id=$1"];
  if (isRestricted(auth.branchIds)) where.push(`list_id in (select id from contact_lists where tenant_id=$1 and ${branchCond(auth.branchIds, "branch_id", params)})`);
  const listId = uuidParam(url, "list_id"); if (listId) { params.push(listId); where.push(`list_id=$${params.length}`); }
  const phone = url.searchParams.get("phone");
  if (phone) { const n = toE164IN(phone); if (!n) throw new ApiError(400, "invalid_parameter", "phone is not a valid Indian mobile number."); params.push(n); where.push(`phone=$${params.length}`); }
  params.push(p.limit, p.offset);
  const rows = (await pool.query(`select id, list_id, name, phone, tags, custom, created_at from contacts where ${where.join(" and ")} order by created_at desc, id limit $${params.length - 1} offset $${params.length}`, params)).rows;
  return list(rows.map(shape), p);
});

const Body = z.object({
  name: z.string().trim().min(1).max(200), phone: z.string().min(5).max(20),
  list_id: z.string().refine(isUuid, "list_id must be a UUID").optional(), list_name: z.string().trim().min(1).max(120).optional(),
  tags: z.array(z.string().max(40)).max(20).optional(),
  branch_id: z.string().refine(isUuid, "branch_id must be a UUID").optional(),
  custom: z.record(z.string().max(60), z.union([z.string().max(500), z.number(), z.boolean()])).optional(),
});

/** Create (or update by phone within the list) one contact. Numbers on a do-not-contact list are refused, matching bulk import. */
export const POST = (req: Request) => withApi(req, async (auth, r) => {
  let body: unknown; try { body = await r.json(); } catch { throw new ApiError(400, "invalid_json", "Send a JSON body."); }
  const p = Body.safeParse(body);
  if (!p.success) throw new ApiError(400, "invalid_request", p.error.issues[0]?.message ?? "Invalid request.");
  if (Object.keys(p.data.custom ?? {}).length > 50) throw new ApiError(400, "invalid_request", "At most 50 custom fields.");
  const phone = toE164IN(p.data.phone);
  if (!phone) throw new ApiError(422, "invalid_phone", "That is not a valid Indian mobile number (10 digits starting 6-9, or +91...).");
  const dnc = await loadDncSets(pool, auth.tenantId);
  if (dnc.tenant.has(phone) || dnc.global.has(phone)) throw new ApiError(409, "do_not_contact", "This number is on a do-not-contact list.");
  const out = await tx(pool, async c => {
    let listId = p.data.list_id;
    if (listId) {
      const l = (await c.query("select branch_id from contact_lists where id=$1 and tenant_id=$2", [listId, auth.tenantId])).rows[0];
      if (!l || !branchAllowed(auth.branchIds, l.branch_id)) throw new ApiError(404, "not_found", "list_id was not found.");
    } else {
      // Lists found or made by name live in one branch: the one asked for, or the key's only branch. A key for every branch may also use none.
      const pick = chooseBranch(auth.branchIds, p.data.branch_id ?? null);
      if ("error" in pick) throw new ApiError(422, "branch_required", "This API key covers several branches: send branch_id, or a list_id.");
      if (pick.branchId && !(await c.query("select 1 from branches where id=$1 and tenant_id=$2", [pick.branchId, auth.tenantId])).rowCount) throw new ApiError(404, "not_found", "branch_id was not found.");
      const name = p.data.list_name ?? "API contacts";
      const anyBranch = !isRestricted(auth.branchIds) && !p.data.branch_id; // unchanged behaviour for all-branch keys that name no branch
      listId = (anyBranch
        ? await c.query("select id from contact_lists where tenant_id=$1 and name=$2 order by created_at limit 1", [auth.tenantId, name])
        : await c.query("select id from contact_lists where tenant_id=$1 and name=$2 and branch_id is not distinct from $3::uuid order by created_at limit 1", [auth.tenantId, name, pick.branchId])).rows[0]?.id
        ?? (await c.query("insert into contact_lists(tenant_id,name,branch_id) values ($1,$2,$3) returning id", [auth.tenantId, name, pick.branchId])).rows[0].id;
    }
    const tags = p.data.tags ? normalizeTags(p.data.tags) : [];
    return (await c.query(`insert into contacts(tenant_id,list_id,name,phone,custom,tags) values ($1,$2,$3,$4,$5,$6)
      on conflict (list_id, phone) do update set name=excluded.name, custom=excluded.custom, tags=excluded.tags
      returning id, list_id, name, phone, tags, custom, created_at, (xmax = 0) as created`, [auth.tenantId, listId, p.data.name, phone, JSON.stringify(p.data.custom ?? {}), tags])).rows[0];
  });
  return Response.json({ data: shape(out) }, { status: out.created ? 201 : 200 });
});
