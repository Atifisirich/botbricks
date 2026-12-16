"use server";
import { formatInr } from "@botbricks/core";
import { listPlivoNumbers, plivoEnv } from "@botbricks/channels";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { pool } from "@/lib/db";
import { UserError, isUuid, writeAudit } from "@/lib/auth/common";
import { IMPERSONATE_MAX_AGE, clearCookie, guarded, setCookie, str } from "@/lib/auth/action";
import * as admin from "@/lib/auth/admin";
import { IMPERSONATE_COOKIE, PREVIEW_COOKIE, getOptionalSession, requirePlatformAdminSession } from "@/lib/session";

/** Every action re-checks the platform-admin flag server-side; the actor is always the real admin. */
async function ctx() {
  const s = await requirePlatformAdminSession();
  return { s, actor: { userId: s.userId, tenantId: null as string | null } };
}
const bool = (f: FormData, k: string) => f.get(k) === "on" || f.get(k) === "true";
const back = (path: string, ok: string) => { revalidatePath(path); return { ok }; };

/* ---- tenants ---- */
export async function setTenantStatusAction(f: FormData) {
  const id = str(f, "tenantId"); const to = `/admin/tenants/${id}`;
  return guarded(to, async () => { const { actor } = await ctx(); await admin.setTenantStatus(pool, actor, id, str(f, "status")); return back(to, "Status updated."); });
}
export async function setFemaleTeluguAction(f: FormData) {
  const id = str(f, "tenantId"); const to = `/admin/tenants/${id}`;
  return guarded(to, async () => { const { actor } = await ctx(); const on = bool(f, "on"); await admin.setFemaleTelugu(pool, actor, id, on); return back(to, on ? "Female Telugu voices switched on." : "Female Telugu voices switched off."); });
}
export async function setTenantConcurrencyAction(f: FormData) {
  const id = str(f, "tenantId"); const to = `/admin/tenants/${id}`;
  return guarded(to, async () => { const { actor } = await ctx(); await admin.setTenantConcurrency(pool, actor, id, str(f, "limit")); return back(to, "Call limit saved. It applies from the next call."); });
}
export async function setTenantCallRateAction(f: FormData) {
  const id = str(f, "tenantId"); const to = `/admin/tenants/${id}`;
  return guarded(to, async () => { const { actor } = await ctx(); await admin.setTenantCallRate(pool, actor, id, str(f, "rateRupees")); return back(to, "Call rate saved. It applies to calls that finish from now on."); });
}
export async function setNoiseCancelAction(f: FormData) {
  const id = str(f, "tenantId"); const to = `/admin/tenants/${id}`;
  return guarded(to, async () => { const { actor } = await ctx(); const level = str(f, "level"); await admin.setNoiseCancel(pool, actor, id, level);
    return back(to, level === "off" ? "Noise cancellation switched off. It applies from the next call." : "Noise cancellation saved. It applies from the next call."); });
}
export async function setLlmAction(f: FormData) {
  const id = str(f, "tenantId"); const to = `/admin/tenants/${id}`;
  return guarded(to, async () => { const { actor } = await ctx(); await admin.setLlm(pool, actor, id, str(f, "model")); return back(to, "AI model saved. It applies from the next call."); });
}
export async function setTenantUsersAction(f: FormData) {
  const id = str(f, "tenantId"); const to = `/admin/tenants/${id}`;
  return guarded(to, async () => { const { actor } = await ctx(); await admin.setTenantUsers(pool, actor, id, str(f, "limit")); return back(to, "Team member limit saved."); });
}
export async function setShortCallAction(f: FormData) {
  const id = str(f, "tenantId"); const to = `/admin/tenants/${id}`;
  return guarded(to, async () => { const { actor } = await ctx(); await admin.setShortCall(pool, actor, id, str(f, "seconds"), str(f, "rupees"));
    return back(to, str(f, "rupees") ? "Short-call price saved. It applies to calls that finish from now on." : "Short-call price removed."); });
}
export async function setKrispAction(f: FormData) {
  const id = str(f, "tenantId"); const to = `/admin/tenants/${id}`;
  return guarded(to, async () => { const { actor } = await ctx(); const on = bool(f, "on"); await admin.setKrisp(pool, actor, id, on);
    return back(to, on ? "Krisp switched on. It applies from the next call." : "Krisp switched off. It applies from the next call."); });
}
export async function setVoiceEngineAction(f: FormData) {
  const id = str(f, "tenantId") || null; const to = id && str(f, "from") !== "providers" ? `/admin/tenants/${id}` : "/admin/providers";
  return guarded(to, async () => { const { actor } = await ctx(); await admin.setVoiceEngine(pool, actor, id, str(f, "engine")); return back(to, "Voice engine saved. It applies from the next call."); });
}
export async function setPremiumAction(f: FormData) {
  const id = str(f, "tenantId") || null; const to = id && str(f, "from") !== "providers" ? `/admin/tenants/${id}` : "/admin/providers";
  return guarded(to, async () => {
    const { actor } = await ctx();
    await admin.setPremium(pool, actor, id, f.getAll("premium").map(String), str(f, "useDefault") === "on");
    return back(to, "Premium voices saved. They apply from the next call.");
  });
}
export async function adjustWalletAction(f: FormData) {
  const id = str(f, "tenantId"); const to = `/admin/tenants/${id}`;
  return guarded(to, async () => {
    const { actor } = await ctx();
    const sign = str(f, "direction") === "debit" ? -1 : 1;
    const paise = admin.rupeesToPaise(str(f, "amount"), "Amount");
    if (paise <= 0) throw new UserError("Enter a positive amount and choose credit or debit.");
    const r = await admin.adjustWallet(pool, actor, id, sign * paise, str(f, "reason"));
    return back(to, `Wallet adjusted. New balance: ${formatInr(r.balancePaise)}.`);
  });
}

export async function grantPackAction(f: FormData) {
  const id = str(f, "tenantId"); const to = `/admin/tenants/${id}`;
  return guarded(to, async () => {
    const { actor } = await ctx();
    const r = await admin.grantPack(pool, actor, id, str(f, "packId"), str(f, "reason"));
    return back(to, `Pack granted until ${r.endsAt.toISOString().slice(0, 10)}.`);
  });
}

export async function addTenantNumberAction(f: FormData) {
  const id = str(f, "tenantId"); const to = `/admin/tenants/${id}`;
  return guarded(to, async () => {
    const { actor } = await ctx();
    const env = plivoEnv();
    if (!env) throw new UserError("Plivo is not connected.");
    // Only a number actually rented on the Plivo account can be allotted; its type comes from Plivo, not the form.
    const picked = (await listPlivoNumbers(env).catch((e: Error) => { throw new UserError(e.message); })).find(n => n.e164 === str(f, "e164"));
    if (!picked) throw new UserError("Choose a number from your Plivo account.");
    await admin.addTenantNumber(pool, actor, id, { e164: picked.e164, numberType: picked.numberType, provider: "plivo", direction: str(f, "direction"), overAllowance: bool(f, "overAllowance"), reason: str(f, "reason") });
    return back(to, "Number allotted.");
  });
}
export async function removeTenantNumberAction(f: FormData) {
  const id = str(f, "tenantId"); const to = `/admin/tenants/${id}`;
  return guarded(to, async () => {
    const { actor } = await ctx();
    await admin.removeTenantNumber(pool, actor, id, str(f, "numberId"));
    return back(to, "Number removed.");
  });
}

/* ---- impersonation ---- */
export async function startImpersonationAction(f: FormData) {
  const id = str(f, "tenantId");
  return guarded(`/admin/tenants/${id}`, async () => {
    const { s } = await ctx();
    if (!isUuid(id)) throw new UserError("Unknown tenant.");
    const t = (await pool.query("select name from tenants where id=$1", [id])).rows[0];
    if (!t) throw new UserError("Unknown tenant.");
    await writeAudit(pool, { userId: s.userId, tenantId: id, impersonatingAdminId: s.userId }, "impersonation.start", "tenant", id, { name: t.name });
    await setCookie(IMPERSONATE_COOKIE, id, IMPERSONATE_MAX_AGE);
    await clearCookie(PREVIEW_COOKIE);
    return { to: "/" };
  });
}
export async function stopImpersonationAction() {
  const s = await getOptionalSession();
  let to = "/studio";
  if (s?.impersonation) {
    await writeAudit(pool, { userId: s.userId, tenantId: s.impersonation.tenantId, impersonatingAdminId: s.userId }, "impersonation.stop", "tenant", s.impersonation.tenantId, {});
    to = `/studio/businesses/${s.impersonation.tenantId}`;
  }
  await clearCookie(IMPERSONATE_COOKIE);
  await clearCookie(PREVIEW_COOKIE);
  redirect(to);
}

/* ---- catalogue ---- */
const packInput = (f: FormData) => ({ name: str(f, "name"), pricePaise: admin.rupeesToPaise(str(f, "priceRupees"), "Price"), maxActiveAgents: str(f, "maxActiveAgents"), maxUsers: str(f, "maxUsers"), maxConcurrent: str(f, "maxConcurrent"), bundledUnits: str(f, "bundledUnits"), includedNumbers: str(f, "includedNumbers") || 0, active: bool(f, "active") });
export async function updatePackAction(f: FormData) { return guarded("/admin/catalog", async () => { const { actor } = await ctx(); await admin.updatePack(pool, actor, str(f, "id"), packInput(f)); return back("/admin/catalog", "Pack saved."); }); }
export async function createPackAction(f: FormData) { return guarded("/admin/catalog", async () => { const { actor } = await ctx(); await admin.createPack(pool, actor, str(f, "productId"), str(f, "slug"), packInput(f)); return back("/admin/catalog", "Pack created."); }); }
const addonInput = (f: FormData) => ({ name: str(f, "name"), extraAgents: str(f, "extraAgents") || 1, pricePaise: admin.rupeesToPaise(str(f, "priceRupees"), "Price"), kind: str(f, "kind") || undefined });
export async function updateAddonAction(f: FormData) { return guarded("/admin/catalog", async () => { const { actor } = await ctx(); await admin.updateAddon(pool, actor, str(f, "id"), addonInput(f)); return back("/admin/catalog", "Add-on saved."); }); }
export async function createAddonAction(f: FormData) { return guarded("/admin/catalog", async () => { const { actor } = await ctx(); await admin.createAddon(pool, actor, str(f, "productId"), addonInput(f)); return back("/admin/catalog", "Add-on created."); }); }
const rateInput = (f: FormData) => ({ ratePaise: admin.rupeesToPaise(str(f, "rateRupees"), "Rate"), floorPaise: admin.rupeesToPaise(str(f, "floorRupees"), "Floor"), pulseSeconds: str(f, "pulseSeconds"), chargeUnanswered: bool(f, "chargeUnanswered") });
export async function saveRateCardAction(f: FormData) {
  return guarded("/admin/catalog", async () => { const { actor } = await ctx(); await admin.saveRateCard(pool, actor, { ...rateInput(f), id: str(f, "id") || undefined, productId: str(f, "productId"), packId: str(f, "packId") || null }); return back("/admin/catalog", "Rate card saved."); });
}
export async function deleteRateCardAction(f: FormData) { return guarded("/admin/catalog", async () => { const { actor } = await ctx(); await admin.deleteRateCard(pool, actor, str(f, "id")); return back("/admin/catalog", "Rate card deleted."); }); }

/* ---- providers ---- */
export async function updateProviderAction(f: FormData) {
  return guarded("/admin/providers", async () => { const { actor } = await ctx(); await admin.updateProvider(pool, actor, str(f, "id"), { costPerUnitPaise: str(f, "cost"), globalConcurrency: str(f, "concurrency"), enabled: bool(f, "enabled") }); return back("/admin/providers", "Provider saved."); });
}

/* ---- categories / templates ---- */
export async function saveCategoryAction(f: FormData) {
  return guarded("/admin/categories", async () => { const { actor } = await ctx(); await admin.saveCategory(pool, actor, { id: str(f, "id") || undefined, slug: str(f, "slug"), name: str(f, "name"), sortOrder: str(f, "sortOrder") || "0", hidden: bool(f, "hidden") }); return back("/admin/categories", "Category saved."); });
}
export async function saveTemplateAction(f: FormData) {
  return guarded("/admin/categories", async () => {
    const { actor } = await ctx();
    await admin.saveTemplate(pool, actor, { id: str(f, "id") || undefined, categoryId: str(f, "categoryId"), productId: str(f, "productId"), name: str(f, "name"), description: str(f, "description"), specJson: str(f, "spec"), sortOrder: str(f, "sortOrder") || "0", hidden: bool(f, "hidden") });
    return back("/admin/categories", "Template saved.");
  });
}

/* ---- DNC / settings ---- */
export async function addDncAction(f: FormData) { return guarded("/admin/dnc", async () => { const { actor } = await ctx(); await admin.addGlobalDnc(pool, actor, str(f, "phone"), str(f, "reason")); return back("/admin/dnc", "Number added to the global do-not-contact list."); }); }
export async function removeDncAction(f: FormData) { return guarded("/admin/dnc", async () => { const { actor } = await ctx(); await admin.removeGlobalDnc(pool, actor, str(f, "id")); return back("/admin/dnc", "Removed."); }); }
export async function updateSellerAction(f: FormData) {
  return guarded("/admin/settings", async () => { const { actor } = await ctx(); await admin.updateSellerDetails(pool, actor, { businessName: str(f, "businessName"), address: str(f, "address"), gstin: str(f, "gstin"), stateCode: str(f, "stateCode"), supportEmail: str(f, "supportEmail") }); return back("/admin/settings", "Seller details saved."); });
}
