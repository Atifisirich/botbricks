/**
 * Give one tenant a Google Business Profile entitlement (for local demos and pilots, until GBP packs are sold through Billing).
 * Uses the PLACEHOLDER 'gbp_starter' pack limits and bundled units; nothing is charged.
 *
 *   DEMO_TENANT_ID=<uuid> npx tsx scripts/gbp-grant.ts            # or: npx tsx scripts/gbp-grant.ts <tenant-uuid>
 *   non-local DB: add CONFIRM_GBP_GRANT=1 (and BOTBRICKS_DB_SCHEMA=botbricks for the shared Supabase project)
 * Then set GBP_ENABLED=on, open Settings → Integrations → Google Business Profile and use "Use sample listings" (mock) or connect Google.
 */
import { makePool, requireConfirmation } from "./_db";

const tenantId = process.argv[2] || process.env.DEMO_TENANT_ID;
if (!tenantId || !/^[0-9a-f-]{36}$/i.test(tenantId)) { console.error("Usage: npx tsx scripts/gbp-grant.ts <tenant-uuid>  (or set DEMO_TENANT_ID)"); process.exit(1); }
const { pool, info } = makePool();
try {
  requireConfirmation(info, "CONFIRM_GBP_GRANT", "gbp-grant");
  const k = (await pool.query("select k.product_id, k.max_active_agents, k.max_users, k.max_concurrent, k.bundled_units from packs k join products p on p.id=k.product_id where p.slug='gbp' and k.slug='gbp_starter'")).rows[0];
  if (!k) throw new Error("Pack gbp_starter not found: apply migration 0031_gbp.sql / run pnpm seed:catalogue first.");
  await pool.query(`insert into entitlements(tenant_id,product_id,max_active_agents,max_users,max_concurrent,bundled_remaining,expires_at)
    values ($1,$2,$3,$4,$5,$6, now() + interval '1 year') on conflict (tenant_id, product_id) do nothing`, [tenantId, k.product_id, k.max_active_agents, k.max_users, k.max_concurrent, k.bundled_units]);
  await pool.query("insert into wallets(tenant_id) values ($1) on conflict do nothing", [tenantId]);
  console.log(`Tenant ${tenantId} now has a Google Business Profile entitlement (${k.bundled_units} bundled replies/posts, 1 year).`);
} finally { await pool.end(); }
