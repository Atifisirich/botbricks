import type { Pool } from "pg";
import { COMING_SOON_SLUGS } from "./products";
import { UserError, type Ctx } from "./campaigns/common";

/** "Notify me" interest in a not-yet-launched product. One row per (tenant, user, product). Tenant and user come from the session only. */
export async function registerInterest(db: Pick<Pool, "query">, ctx: Ctx, slug: string, note: string): Promise<void> {
  if (!(COMING_SOON_SLUGS as readonly string[]).includes(slug)) throw new UserError("That product is not available for sign-up.");
  const clean = note.trim().slice(0, 500) || null;
  await db.query(
    `insert into product_interest(tenant_id,user_id,product_slug,note) values ($1,$2,$3,$4)
     on conflict (tenant_id,user_id,product_slug) do update set note=excluded.note`, [ctx.tenantId, ctx.userId, slug, clean]);
}

export async function withdrawInterest(db: Pick<Pool, "query">, ctx: Ctx, slug: string): Promise<void> {
  await db.query("delete from product_interest where tenant_id=$1 and user_id=$2 and product_slug=$3", [ctx.tenantId, ctx.userId, slug]);
}

export async function getInterest(db: Pick<Pool, "query">, ctx: Ctx, slug: string): Promise<{ registered: boolean; note: string | null; tenantCount: number }> {
  const mine = (await db.query("select note from product_interest where tenant_id=$1 and user_id=$2 and product_slug=$3", [ctx.tenantId, ctx.userId, slug])).rows[0];
  const n = (await db.query("select count(*)::int n from product_interest where tenant_id=$1 and product_slug=$2", [ctx.tenantId, slug])).rows[0].n as number;
  return { registered: !!mine, note: mine?.note ?? null, tenantCount: n };
}
