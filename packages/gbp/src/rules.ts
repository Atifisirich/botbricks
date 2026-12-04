import { chargeUsage } from "@botbricks/core";
import type { GbpCtx, Role } from "./types";

/** An error whose message is safe to show to the user as-is (same name the web app's guarded() recognises). */
export class UserError extends Error { constructor(m: string) { super(m); this.name = "UserError"; } }

// ---------- roles ----------
/** Approving (and therefore publishing) a reply or post: tenant admins and agent managers. Viewers never. */
export const canApprove = (role: Role) => role === "tenant_admin" || role === "agent_manager";
/** Editing a draft / composing a post: same as approving. */
export const canEditDrafts = canApprove;
/** Connecting Google, mapping locations, turning on auto-publish: tenant admins only (it changes what is published in the tenant's name). */
export const canManageConnection = (role: Role) => role === "tenant_admin";

export function assertCanApprove(ctx: GbpCtx) {
  if (!canApprove(ctx.role)) throw new UserError("Your role is read-only. Ask a tenant admin or agent manager to approve replies.");
  if (ctx.readOnly) throw new UserError("Your subscription has expired, so your account is read-only until it is renewed.");
}
export function assertCanEdit(ctx: GbpCtx) {
  if (!canEditDrafts(ctx.role)) throw new UserError("Your role is read-only. Ask a tenant admin or agent manager to edit drafts.");
  if (ctx.readOnly) throw new UserError("Your subscription has expired, so your account is read-only until it is renewed.");
}
export function assertCanManage(ctx: GbpCtx) {
  if (!canManageConnection(ctx.role)) throw new UserError("Only a tenant admin can connect Google Business Profile or change location settings.");
  if (ctx.readOnly) throw new UserError("Your subscription has expired, so your account is read-only until it is renewed.");
}

/** Branch scope from the session: restricted members only touch records in their branches (NULL branch = tenant-wide, hidden from them). */
export const branchOk = (branchIds: readonly string[] | undefined, branchId: string | null | undefined) =>
  !branchIds || branchIds.length === 0 || (!!branchId && branchIds.includes(branchId));

// ---------- auto-publish ----------
export interface AutoPublishInput { autoPublishPositive: boolean; rating: number | null; draft: string | null | undefined; needsFollowUp: boolean; hasExternalReply?: boolean }
/**
 * Auto-publish only when the location opted in AND the review is 4 or 5 stars AND the draft is non-empty AND the AI did not flag it
 * for follow-up (a 4-star review that mentions a problem still goes to a human). 1-3 star reviews ALWAYS wait for approval.
 */
export function shouldAutoPublish(i: AutoPublishInput): boolean {
  if (!i.autoPublishPositive || i.hasExternalReply) return false;
  if (i.rating !== 4 && i.rating !== 5) return false;
  if (!i.draft || !i.draft.trim()) return false;
  return !i.needsFollowUp;
}

// ---------- text limits ----------
export const MAX_REPLY_CHARS = 4000;      // Google caps reply comments at 4096 bytes; stay under it for multi-byte scripts too
export const MAX_POST_CHARS = 1500;       // LocalPost.summary limit
export function cleanReply(text: unknown): string {
  const t = String(text ?? "").replace(/\r\n/g, "\n").trim();
  if (!t) throw new UserError("The reply is empty. Write a reply or regenerate the draft.");
  if (t.length > MAX_REPLY_CHARS || Buffer.byteLength(t, "utf8") > 4096) throw new UserError("The reply is too long for Google (about 4,000 characters at most).");
  return t;
}
export function cleanPostSummary(text: unknown): string {
  const t = String(text ?? "").replace(/\r\n/g, "\n").trim();
  if (!t) throw new UserError("The post text is empty.");
  if (t.length > MAX_POST_CHARS) throw new UserError(`Google posts can be at most ${MAX_POST_CHARS} characters.`);
  return t;
}
export function cleanHttpsUrl(u: unknown, what: string): string | null {
  const s = String(u ?? "").trim();
  if (!s) return null;
  let url: URL; try { url = new URL(s); } catch { throw new UserError(`${what} is not a valid web address.`); }
  if (url.protocol !== "https:") throw new UserError(`${what} must start with https://`);
  return url.toString();
}

// ---------- metering ----------
export interface RateCard { ratePaise: number }
/** Placeholder price if no rate card row exists for product 'gbp' (Rs 2.00 per published reply or post). */
export const DEFAULT_GBP_RATE_PAISE = 200;
/** One published reply or post = 1 unit. Bundled units from the pack are used first, then the wallet is charged at the rate card. */
export function meterCharge(units: number, bundledRemaining: number, ratePaise: number) {
  if (!Number.isInteger(units) || units < 0) throw new Error("units must be a non-negative integer");
  if (!Number.isInteger(ratePaise) || ratePaise < 0) throw new Error("rate must be integer paise");
  const c = chargeUsage(units, Math.floor(Math.max(0, bundledRemaining)), ratePaise);
  return { billedUnits: c.billedMinutes, bundledUsed: c.bundledUsed, chargedUnits: c.chargedMinutes, amountPaise: c.amountPaise };
}
/** Can the tenant pay for one more unit? Bundled units cover it; otherwise spendable wallet (balance + credit) must cover the rate. */
export const canAffordUnit = (w: { balancePaise: number; creditLimitPaise: number }, bundledRemaining: number, ratePaise: number) =>
  bundledRemaining >= 1 || w.balancePaise + w.creditLimitPaise >= ratePaise;

// ---------- gate ----------
export interface GateInput { productLaunched: boolean; envFlag: string | undefined; entitlement: { expiresAt: Date | null } | null; now: Date }
/** GBP is usable when the product is launched OR GBP_ENABLED=on, AND the tenant holds an unexpired 'gbp' entitlement. */
export function gbpGate(i: GateInput): { enabled: boolean; entitled: boolean; ok: boolean } {
  const enabled = i.productLaunched || (i.envFlag ?? "").trim().toLowerCase() === "on";
  const entitled = !!i.entitlement && (!i.entitlement.expiresAt || i.entitlement.expiresAt > i.now);
  return { enabled, entitled, ok: enabled && entitled };
}
