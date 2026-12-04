import type { Pool } from "pg";
import { EMAIL_RE, UserError, cleanName, cleanTaxIdentity, isUuid, optText, tx, writeAudit, type Actor, type Q } from "./common";
import type { AuthUser } from "./identity";

export interface SignupInput { businessName: string; category: string; stateCode: string; gstin?: string | null; fullName?: string | null }

/**
 * Create tenant + wallet(0) + tenant_admin membership + profile + audit in ONE transaction. Safe for users that already
 * exist in auth.users (e.g. teachers from the other app): only BotBricks tables are written, nothing of theirs is altered.
 */
export async function provisionTenant(db: Pool, user: AuthUser, input: SignupInput): Promise<{ tenantId: string }> {
  const name = cleanName(input.businessName, "Business name");
  const tax = cleanTaxIdentity(input.stateCode, input.gstin);
  const fullName = optText(input.fullName, 120) ?? user.fullName ?? null;
  return tx(db, async c => {
    await c.query("select pg_advisory_xact_lock(hashtext($1))", [`signup:${user.id}`]);
    const cat = (await c.query("select id from business_categories where hidden=false and (slug=$1 or id::text=$1)", [String(input.category)])).rows[0] as { id: string } | undefined;
    if (!cat) throw new UserError("Choose a business category.");
    const dup = await c.query("select 1 from memberships m join tenants t on t.id=m.tenant_id where m.user_id=$1 and lower(t.name)=lower($2)", [user.id, name]);
    if (dup.rowCount) throw new UserError("You already have a business with this name.");
    const t = (await c.query("insert into tenants(name,category_id,gstin,state_code,billing_email) values ($1,$2,$3,$4,$5) returning id", [name, cat.id, tax.gstin, tax.stateCode, user.email || null])).rows[0] as { id: string };
    await c.query("insert into wallets(tenant_id,balance_paise) values ($1,0)", [t.id]);
    await c.query("insert into memberships(tenant_id,user_id,role) values ($1,$2,'tenant_admin')", [t.id, user.id]);
    await c.query("insert into profiles(user_id,full_name,email) values ($1,$2,$3) on conflict (user_id) do update set full_name=coalesce(profiles.full_name, excluded.full_name), email=coalesce(profiles.email, excluded.email)", [user.id, fullName, user.email || null]);
    await writeAudit(c, { userId: user.id, tenantId: t.id }, "tenant.signup", "tenant", t.id, { name, category: cat.id, state_code: tax.stateCode });
    return { tenantId: t.id };
  });
}

/** Make sure a profile row exists (used when someone joins by invite). Never overwrites existing values. */
export async function ensureProfile(q: Q, user: AuthUser) {
  await q.query("insert into profiles(user_id,full_name,email) values ($1,$2,$3) on conflict (user_id) do update set full_name=coalesce(profiles.full_name, excluded.full_name), email=coalesce(profiles.email, excluded.email)", [user.id, user.fullName ?? null, user.email || null]);
}

/* ---------------- business profile ---------------- */
export interface BusinessProfile { id: string; name: string; gstin: string | null; stateCode: string | null; address: string | null; billingEmail: string | null; categoryName: string | null; status: string }
export async function getBusinessProfile(q: Q, tenantId: string): Promise<BusinessProfile | null> {
  const r = (await q.query("select t.id,t.name,t.gstin,t.state_code,t.address,t.billing_email,t.status,c.name as category from tenants t left join business_categories c on c.id=t.category_id where t.id=$1", [tenantId])).rows[0];
  return r ? { id: r.id, name: r.name, gstin: r.gstin, stateCode: r.state_code, address: r.address, billingEmail: r.billing_email, categoryName: r.category, status: r.status } : null;
}
export async function updateBusinessProfile(q: Q, actor: Actor, i: { name: string; gstin?: string | null; stateCode: string; address?: string | null; billingEmail?: string | null }) {
  if (!actor.tenantId) throw new UserError("No business selected.");
  const name = cleanName(i.name, "Business name");
  const tax = cleanTaxIdentity(i.stateCode, i.gstin);
  const email = (i.billingEmail ?? "").trim().toLowerCase();
  if (email && !EMAIL_RE.test(email)) throw new UserError("Enter a valid billing email.");
  await q.query("update tenants set name=$2, gstin=$3, state_code=$4, address=$5, billing_email=$6 where id=$1", [actor.tenantId, name, tax.gstin, tax.stateCode, optText(i.address, 500), email || null]);
  await writeAudit(q, actor, "tenant.profile_update", "tenant", actor.tenantId, { name, state_code: tax.stateCode, gstin: tax.gstin });
}

/* ---------------- branches ---------------- */
export interface Branch { id: string; name: string; city: string | null }
export const listBranches = async (q: Q, tenantId: string): Promise<Branch[]> =>
  (await q.query("select id,name,city from branches where tenant_id=$1 order by name", [tenantId])).rows;

export async function createBranch(q: Q, actor: Actor, i: { name: string; city?: string | null }): Promise<string> {
  const name = cleanName(i.name, "Branch name", 80);
  const tenantId = actor.tenantId!;
  const dup = await q.query("select 1 from branches where tenant_id=$1 and lower(name)=lower($2)", [tenantId, name]);
  if (dup.rowCount) throw new UserError("A branch with this name already exists.");
  const id = (await q.query("insert into branches(tenant_id,name,city) values ($1,$2,$3) returning id", [tenantId, name, optText(i.city, 80)])).rows[0].id as string;
  await writeAudit(q, actor, "branch.create", "branch", id, { name });
  return id;
}
export async function updateBranch(q: Q, actor: Actor, id: string, i: { name: string; city?: string | null }) {
  if (!isUuid(id)) throw new UserError("Unknown branch.");
  const name = cleanName(i.name, "Branch name", 80);
  const dup = await q.query("select 1 from branches where tenant_id=$1 and lower(name)=lower($2) and id<>$3", [actor.tenantId, name, id]);
  if (dup.rowCount) throw new UserError("A branch with this name already exists.");
  const r = await q.query("update branches set name=$3, city=$4 where id=$1 and tenant_id=$2", [id, actor.tenantId, name, optText(i.city, 80)]);
  if (!r.rowCount) throw new UserError("Unknown branch.");
  await writeAudit(q, actor, "branch.update", "branch", id, { name });
}
/** Deleting a branch that agents/campaigns/contacts still use is refused (FKs); user branch access is cleaned up. */
export async function deleteBranch(db: Pool, actor: Actor, id: string) {
  if (!isUuid(id)) throw new UserError("Unknown branch.");
  await tx(db, async c => {
    const b = (await c.query("select name from branches where id=$1 and tenant_id=$2 for update", [id, actor.tenantId])).rows[0];
    if (!b) throw new UserError("Unknown branch.");
    const used = await c.query(
      `select (select count(*) from agents where branch_id=$1) + (select count(*) from campaigns where branch_id=$1) + (select count(*) from contact_lists where branch_id=$1)
            + (select count(*) from conversations where branch_id=$1) + (select count(*) from dashboards where branch_id=$1) as n`, [id]);
    if (Number(used.rows[0].n) > 0) throw new UserError("This branch is still used by agents, campaigns, contacts or call history, so it cannot be deleted. Rename it instead.");
    await c.query("update memberships set branch_ids=array_remove(branch_ids,$1) where tenant_id=$2", [id, actor.tenantId]);
    await c.query("update invitations set branch_ids=array_remove(branch_ids,$1) where tenant_id=$2 and accepted_at is null", [id, actor.tenantId]);
    await c.query("delete from branches where id=$1 and tenant_id=$2", [id, actor.tenantId]);
    await writeAudit(c, actor, "branch.delete", "branch", id, { name: b.name });
  });
}
