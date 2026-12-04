import { createHash, randomBytes } from "node:crypto";
import type { Pool } from "pg";
import { canAddUser, type Entitlement } from "@botbricks/core";
import { EMAIL_RE, UserError, isRole, isUuid, normEmail, tx, writeAudit, type Actor, type Q, type Role } from "./common";
import { ensureProfile } from "./tenancy";
import type { AuthUser } from "./identity";

export const INVITE_TTL_DAYS = 7;
/** A tenant with no active pack yet gets exactly one seat (the owner). */
export const NO_PACK_MAX_USERS = 1;
export const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

/** Tenant-wide entitlement: the most generous unexpired product entitlement; one seat when nothing is bought yet. */
export async function tenantEntitlement(q: Q, tenantId: string, now = new Date()): Promise<Entitlement> {
  const r = (await q.query("select max_active_agents,max_users,max_concurrent,expires_at from entitlements where tenant_id=$1 and (expires_at is null or expires_at > $2)", [tenantId, now])).rows;
  if (!r.length) return { maxActiveAgents: 0, maxUsers: NO_PACK_MAX_USERS, maxConcurrentCalls: 0, expiresAt: null };
  return {
    maxActiveAgents: Math.max(...r.map(x => Number(x.max_active_agents))), maxUsers: Math.max(...r.map(x => Number(x.max_users))),
    maxConcurrentCalls: Math.max(...r.map(x => Number(x.max_concurrent))), expiresAt: null,
  };
}

export interface Member { userId: string; role: Role; branchIds: string[]; fullName: string | null; email: string | null }
export interface Invite { id: string; email: string; role: Role; branchIds: string[]; expiresAt: Date; expired: boolean }
export async function listMembers(q: Q, tenantId: string): Promise<Member[]> {
  return (await q.query(`select m.user_id,m.role,m.branch_ids,p.full_name,p.email from memberships m left join profiles p on p.user_id=m.user_id
    where m.tenant_id=$1 order by (m.role='tenant_admin') desc, p.email`, [tenantId])).rows.map(r => ({ userId: r.user_id, role: r.role, branchIds: r.branch_ids, fullName: r.full_name, email: r.email }));
}
export async function listInvites(q: Q, tenantId: string): Promise<Invite[]> {
  return (await q.query("select id,email,role,branch_ids,expires_at from invitations where tenant_id=$1 and accepted_at is null order by created_at desc", [tenantId]))
    .rows.map(r => ({ id: r.id, email: r.email, role: r.role, branchIds: r.branch_ids, expiresAt: r.expires_at, expired: new Date(r.expires_at) <= new Date() }));
}

async function checkBranches(q: Q, tenantId: string, ids: string[]): Promise<string[]> {
  const clean = [...new Set(ids.filter(isUuid))];
  if (clean.length !== new Set(ids).size) throw new UserError("Unknown branch.");
  if (!clean.length) return [];
  const r = await q.query("select count(*)::int as n from branches where tenant_id=$1 and id = any($2::uuid[])", [tenantId, clean]);
  if (r.rows[0].n !== clean.length) throw new UserError("Unknown branch.");
  return clean;
}

/** Invite by email (tenant_admin only; the caller checks the role). Enforces entitlement max_users incl. pending invites. */
export async function inviteMember(db: Pool, actor: Actor, i: { email: string; role: string; branchIds?: string[] }, now = new Date()): Promise<{ token: string; invitationId: string; email: string }> {
  const email = normEmail(i.email);
  if (!EMAIL_RE.test(email)) throw new UserError("Enter a valid email address.");
  if (!isRole(i.role)) throw new UserError("Choose a role.");
  const tenantId = actor.tenantId!;
  return tx(db, async c => {
    await c.query("select 1 from tenants where id=$1 for update", [tenantId]);   // serialise seat counting per tenant
    const branchIds = await checkBranches(c, tenantId, i.branchIds ?? []);
    const member = await c.query("select 1 from memberships m join profiles p on p.user_id=m.user_id where m.tenant_id=$1 and lower(p.email)=$2", [tenantId, email]);
    if (member.rowCount) throw new UserError("This person is already on your team.");
    await c.query("delete from invitations where tenant_id=$1 and email=$2 and accepted_at is null", [tenantId, email]);   // re-invite replaces
    const ent = await tenantEntitlement(c, tenantId, now);
    const seats = Number((await c.query(
      "select (select count(*) from memberships where tenant_id=$1) + (select count(*) from invitations where tenant_id=$1 and accepted_at is null and expires_at > $2) as n", [tenantId, now])).rows[0].n);
    const ok = canAddUser(ent, seats);
    if (!ok.ok) throw new UserError(`${ok.reason} Upgrade your pack to add more people.`);
    const token = randomBytes(32).toString("base64url");
    const expires = new Date(now.getTime() + INVITE_TTL_DAYS * 86_400_000);
    const id = (await c.query("insert into invitations(tenant_id,email,role,branch_ids,token_hash,invited_by,expires_at) values ($1,$2,$3,$4,$5,$6,$7) returning id",
      [tenantId, email, i.role, branchIds, hashToken(token), actor.userId, expires])).rows[0].id as string;
    await writeAudit(c, actor, "team.invite", "invitation", id, { email, role: i.role, branch_ids: branchIds });
    return { token, invitationId: id, email };
  });
}

export async function revokeInvite(q: Q, actor: Actor, id: string) {
  if (!isUuid(id)) throw new UserError("Unknown invitation.");
  const r = await q.query("delete from invitations where id=$1 and tenant_id=$2 and accepted_at is null returning email", [id, actor.tenantId]);
  if (!r.rowCount) throw new UserError("Unknown invitation.");
  await writeAudit(q, actor, "team.invite_revoke", "invitation", id, { email: r.rows[0].email });
}

export interface InvitePreview { tenantName: string; email: string; role: Role; state: "open" | "expired" | "used" }
export async function previewInvite(q: Q, token: string, now = new Date()): Promise<InvitePreview | null> {
  const r = (await q.query("select i.email,i.role,i.expires_at,i.accepted_at,t.name from invitations i join tenants t on t.id=i.tenant_id where i.token_hash=$1", [hashToken(String(token))])).rows[0];
  if (!r) return null;
  return { tenantName: r.name, email: r.email, role: r.role, state: r.accepted_at ? "used" : new Date(r.expires_at) <= now ? "expired" : "open" };
}

/** Accept: the signed-in, email-confirmed user must own the invited address. Joins the tenant with the invited role/branches. */
export async function acceptInvite(db: Pool, user: AuthUser, token: string, now = new Date()): Promise<{ tenantId: string }> {
  return tx(db, async c => {
    const inv = (await c.query("select * from invitations where token_hash=$1 for update", [hashToken(String(token))])).rows[0];
    if (!inv || inv.accepted_at) throw new UserError("This invitation is no longer valid.");
    if (new Date(inv.expires_at) <= now) throw new UserError("This invitation has expired. Ask your admin to send a new one.");
    if (!user.emailConfirmed || normEmail(user.email) !== inv.email) throw new UserError(`This invitation was sent to ${inv.email}. Sign in with that email address (and confirm it) to accept.`);
    const t = (await c.query("select status from tenants where id=$1", [inv.tenant_id])).rows[0];
    if (!t || t.status === "suspended") throw new UserError("This business is not accepting new members right now.");
    await c.query("insert into memberships(tenant_id,user_id,role,branch_ids) values ($1,$2,$3,$4) on conflict (tenant_id,user_id) do nothing", [inv.tenant_id, user.id, inv.role, inv.branch_ids]);
    await c.query("update invitations set accepted_at=$2, accepted_by=$3 where id=$1", [inv.id, now, user.id]);
    await ensureProfile(c, user);
    await writeAudit(c, { userId: user.id, tenantId: inv.tenant_id }, "team.invite_accept", "invitation", inv.id, { email: inv.email, role: inv.role });
    return { tenantId: inv.tenant_id as string };
  });
}

async function adminCountAfter(c: Q, tenantId: string, userId: string, willBeAdmin: boolean): Promise<number> {
  const r = await c.query("select count(*)::int as n from memberships where tenant_id=$1 and role='tenant_admin' and user_id<>$2", [tenantId, userId]);
  return r.rows[0].n + (willBeAdmin ? 1 : 0);
}

export async function changeMember(db: Pool, actor: Actor, userId: string, i: { role: string; branchIds?: string[] }) {
  if (!isUuid(userId)) throw new UserError("Unknown member.");
  if (!isRole(i.role)) throw new UserError("Choose a role.");
  await tx(db, async c => {
    await c.query("select 1 from tenants where id=$1 for update", [actor.tenantId]);   // serialise: two admins demoting each other must not both pass the last-admin check
    const m = (await c.query("select role from memberships where tenant_id=$1 and user_id=$2 for update", [actor.tenantId, userId])).rows[0];
    if (!m) throw new UserError("Unknown member.");
    if (await adminCountAfter(c, actor.tenantId!, userId, i.role === "tenant_admin") < 1) throw new UserError("A business needs at least one admin. Make someone else an admin first.");
    const branchIds = i.role === "tenant_admin" ? [] : await checkBranches(c, actor.tenantId!, i.branchIds ?? []);
    await c.query("update memberships set role=$3, branch_ids=$4 where tenant_id=$1 and user_id=$2", [actor.tenantId, userId, i.role, branchIds]);
    await writeAudit(c, actor, "team.change_role", "user", userId, { from: m.role, to: i.role, branch_ids: branchIds });
  });
}

export async function removeMember(db: Pool, actor: Actor, userId: string) {
  if (!isUuid(userId)) throw new UserError("Unknown member.");
  await tx(db, async c => {
    await c.query("select 1 from tenants where id=$1 for update", [actor.tenantId]);
    const m = (await c.query("select role from memberships where tenant_id=$1 and user_id=$2 for update", [actor.tenantId, userId])).rows[0];
    if (!m) throw new UserError("Unknown member.");
    if (await adminCountAfter(c, actor.tenantId!, userId, false) < 1) throw new UserError("You cannot remove the last admin of a business.");
    await c.query("delete from memberships where tenant_id=$1 and user_id=$2", [actor.tenantId, userId]);
    await writeAudit(c, actor, "team.remove", "user", userId, { role: m.role });
  });
}
