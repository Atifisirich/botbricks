import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { concurrencyKey, toE164IN } from "@botbricks/core";
import { PLATFORM } from "@botbricks/config";
import { femaleTeluguKey, parsePremiums, krispKey, LLM_CHOICES, llmKey, shortCallKey, NOISE_CANCEL_DEFAULT, NOISE_CANCEL_MAX, NOISE_CANCEL_MIN, noiseCancelKey, PREMIUM_ALL, PREMIUM_DEFAULT_KEY, premiumKey, VOICE_ENGINE_DEFAULT_KEY, voiceEngineKey, type PremiumCompany } from "@botbricks/channels";
import { femaleTeluguAllowed } from "@botbricks/jobs";
import { coveringSubscription, startTerm } from "@botbricks/billing";
import { GST_STATES, UserError, cleanName, cleanTaxIdentity, isUuid, optText, tx, writeAudit, type Actor, type Q } from "./common";

/** Platform (super admin) operations. Callers MUST have checked session.isPlatformAdmin; every mutation is audited. */

const int = (v: unknown, what: string, min = 0, max = 1_000_000_000): number => {
  const n = typeof v === "number" ? v : Number(String(v ?? "").trim());
  if (!Number.isInteger(n) || n < min || n > max) throw new UserError(`${what} must be a whole number between ${min} and ${max}.`);
  return n;
};
/** Rupees typed by an admin -> integer paise (no float drift: parsed from the string). */
export function rupeesToPaise(v: unknown, what = "Amount"): number {
  const s = String(v ?? "").trim().replace(/,/g, "");
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) throw new UserError(`${what} must be a rupee amount like 1500 or 1500.50.`);
  const neg = s.startsWith("-"); const [r, p = ""] = s.replace("-", "").split(".");
  const paise = Number(r) * 100 + Number(p.padEnd(2, "0"));
  if (!Number.isSafeInteger(paise)) throw new UserError(`${what} is too large.`);
  return neg ? -paise : paise;
}

/* ---------------- tenants ---------------- */
export interface TenantRow { id: string; name: string; status: string; category: string | null; created_at: Date; balance_paise: number; members: number; packs: string | null }
export async function listTenants(q: Q, f: { search?: string; status?: string } = {}): Promise<TenantRow[]> {
  const params: unknown[] = []; const w: string[] = [];
  if (f.search?.trim()) { params.push(`%${f.search.trim()}%`); w.push(`t.name ilike $${params.length}`); }
  if (f.status && ["active", "suspended", "expired"].includes(f.status)) { params.push(f.status); w.push(`t.status = $${params.length}`); }
  const r = await q.query(`select t.id,t.name,t.status,c.name as category,t.created_at, coalesce(w.balance_paise,0)::bigint as balance_paise,
      (select count(*) from memberships m where m.tenant_id=t.id)::int as members,
      (select string_agg(pk.name, ', ') from tenant_subscriptions s join packs pk on pk.id=s.pack_id where s.tenant_id=t.id and s.status='active' and s.ends_at > now()) as packs
    from tenants t left join business_categories c on c.id=t.category_id left join wallets w on w.tenant_id=t.id
    ${w.length ? "where " + w.join(" and ") : ""} order by t.created_at desc limit 500`, params);
  return r.rows.map(x => ({ ...x, balance_paise: Number(x.balance_paise) }));
}

export async function getTenantDetail(q: Q, id: string) {
  if (!isUuid(id)) return null;
  const t = (await q.query("select t.*, c.name as category_name from tenants t left join business_categories c on c.id=t.category_id where t.id=$1", [id])).rows[0];
  if (!t) return null;
  const [wallet, subs, ents, members, txns, numbers] = await Promise.all([
    q.query("select balance_paise,credit_limit_paise,low_threshold_paise from wallets where tenant_id=$1", [id]),
    q.query("select s.id,p.name as product,pk.name as pack,s.extra_agents,s.extra_landlines,s.mobile_numbers,s.starts_at,s.ends_at,s.status from tenant_subscriptions s join products p on p.id=s.product_id join packs pk on pk.id=s.pack_id where s.tenant_id=$1 order by s.ends_at desc", [id]),
    q.query("select p.name as product,p.slug as product_slug,e.max_active_agents,e.max_users,e.max_concurrent,e.bundled_remaining,e.expires_at,e.max_landlines,e.max_mobiles from entitlements e join products p on p.id=e.product_id where e.tenant_id=$1", [id]),
    q.query("select m.user_id,m.role,pr.email,pr.full_name from memberships m left join profiles pr on pr.user_id=m.user_id where m.tenant_id=$1 order by m.role, pr.email", [id]),
    q.query("select id,amount_paise,kind,ref_type,balance_after_paise,created_at from wallet_transactions where tenant_id=$1 order by created_at desc limit 25", [id]),
    q.query("select p.id,p.e164,p.provider,p.direction,p.number_type,a.name as agent_name from phone_numbers p left join agents a on a.id=p.agent_id where p.tenant_id=$1 order by p.e164", [id]),
  ]);
  return { tenant: t, wallet: wallet.rows[0] ?? null, subscriptions: subs.rows, entitlements: ents.rows, members: members.rows, transactions: txns.rows, numbers: numbers.rows, femaleTelugu: await femaleTeluguAllowed(q as Parameters<typeof femaleTeluguAllowed>[0], id), concurrency: await concurrencySetting(q, id),
    seats: Number((await q.query("select (select count(*) from memberships where tenant_id=$1) + (select count(*) from invitations where tenant_id=$1 and accepted_at is null and expires_at > now()) as n", [id])).rows[0].n),
    voiceEngine: await voiceEngineSetting(q, id), voiceEngineDefault: (await voiceEngineSetting(q, null)) ?? "plivo",
    premium: await premiumSetting(q, id), premiumDefault: (await premiumSetting(q, null)) ?? PREMIUM_ALL, callRate: await callRateSetting(q, id), noiseCancel: await noiseCancelSetting(q, id), krisp: (await q.query("select value from platform_settings where key=$1", [krispKey(id)])).rows[0]?.value === true,
    shortCall: (await q.query("select value from platform_settings where key=$1", [shortCallKey(id)])).rows[0]?.value as { seconds: number; paise: number } | undefined ?? null,
    llm: ((await q.query("select value from platform_settings where key=$1", [llmKey(id)])).rows[0]?.value as string | undefined) ?? "sarvam-105b" };
}

/** This business's own per-minute call rate (paise, before GST), and what applies without one. */
export async function callRateSetting(q: Q, tenantId: string): Promise<{ ownPaise: number | null; defaultPaise: number }> {
  const rows = (await q.query(`select tenant_id, rate_paise from rate_cards where product_id=(select id from products where slug='calling')
    and (tenant_id=$1 or tenant_id is null) order by (tenant_id is not null) desc, (pack_id is null) desc`, [tenantId])).rows;
  const own = rows.find(r => r.tenant_id), platform = rows.find(r => !r.tenant_id);
  return { ownPaise: own ? Number(own.rate_paise) : null, defaultPaise: platform ? Number(platform.rate_paise) : Math.round(PLATFORM.defaultPerMinuteRateInr * 100) };
}

/**
 * The super admin sets what one business pays per call minute, before GST. Empty removes it, so the platform rate applies.
 * Applies to calls that finish from now on; earlier calls keep what they were charged.
 */
export async function setTenantCallRate(q: Q, actor: Actor, tenantId: string, rupees: string) {
  if (!isUuid(tenantId) || !(await q.query("select 1 from tenants where id=$1", [tenantId])).rowCount) throw new UserError("Unknown tenant.");
  const product = (await q.query("select id from products where slug='calling'")).rows[0]?.id as string | undefined;
  if (!product) throw new UserError("The calling product is missing.");
  const existing = (await q.query("select id from rate_cards where tenant_id=$1 and product_id=$2 order by (pack_id is null) desc", [tenantId, product])).rows;
  if (!rupees.trim()) {
    if (existing.length) await q.query("delete from rate_cards where tenant_id=$1 and product_id=$2", [tenantId, product]);
    await writeAudit(q, { ...actor, tenantId }, "admin.call_rate", "tenant", tenantId, { rate_paise: null });
    return;
  }
  const paise = Number(rupeesToPaise(rupees, "Rate"));
  if (!(paise > 0) || paise > 100_000) throw new UserError("Enter a rate between Rs 0.01 and Rs 1,000 a minute.");
  if (existing.length) await q.query("update rate_cards set rate_paise=$3, floor_paise=least(floor_paise,$3) where tenant_id=$1 and product_id=$2", [tenantId, product, paise]);
  else await q.query("insert into rate_cards(tenant_id,product_id,rate_paise,floor_paise,pulse_seconds,charge_unanswered) values ($1,$2,$3,$3,60,false)", [tenantId, product, paise]);
  await writeAudit(q, { ...actor, tenantId }, "admin.call_rate", "tenant", tenantId, { rate_paise: paise });
}

export async function setTenantStatus(q: Q, actor: Actor, tenantId: string, status: string) {
  if (!isUuid(tenantId) || !["active", "suspended", "expired"].includes(status)) throw new UserError("Invalid tenant status.");
  const old = (await q.query("select status from tenants where id=$1 for update", [tenantId])).rows[0];
  if (!old) throw new UserError("Unknown tenant.");
  await q.query("update tenants set status=$2 where id=$1", [tenantId, status]);
  await writeAudit(q, { ...actor, tenantId }, "admin.tenant_status", "tenant", tenantId, { from: old.status, to: status });
}

/** What is saved for a business, or for the platform when tenantId is null. Null means nothing saved. */
export async function voiceEngineSetting(q: Q, tenantId: string | null): Promise<"plivo" | "sarvam" | null> {
  const v = (await q.query("select value from platform_settings where key=$1", [tenantId ? voiceEngineKey(tenantId) : VOICE_ENGINE_DEFAULT_KEY])).rows[0]?.value;
  return v === "plivo" || v === "sarvam" ? v : null;
}

/** Plivo or Sarvam voices, for one business or (tenantId null) the whole platform. "default" removes a business's own choice. */
export async function setVoiceEngine(q: Q, actor: Actor, tenantId: string | null, engine: string) {
  if (tenantId !== null && (!isUuid(tenantId) || !(await q.query("select 1 from tenants where id=$1", [tenantId])).rowCount)) throw new UserError("Unknown tenant.");
  if (!["plivo", "sarvam", ...(tenantId ? ["default"] : [])].includes(engine)) throw new UserError("Choose Plivo or Sarvam.");
  const key = tenantId ? voiceEngineKey(tenantId) : VOICE_ENGINE_DEFAULT_KEY;
  if (engine === "default") await q.query("delete from platform_settings where key=$1", [key]);
  else await q.query("insert into platform_settings(key,value) values ($1,$2::jsonb) on conflict (key) do update set value=$2::jsonb, updated_at=now()", [key, JSON.stringify(engine)]);
  await writeAudit(q, { ...actor, tenantId }, "admin.voice_engine", tenantId ? "tenant" : "platform", tenantId, { engine });
}

/** The premium voices saved for a business, or for the platform when tenantId is null. Null means nothing saved. */
export async function premiumSetting(q: Q, tenantId: string | null): Promise<PremiumCompany[] | null> {
  const v = (await q.query("select value from platform_settings where key=$1", [tenantId ? premiumKey(tenantId) : PREMIUM_DEFAULT_KEY])).rows[0]?.value;
  return parsePremiums(v);
}

/**
 * Which premium voice companies a business may use (any of Premium 1 ElevenLabs, 2 Cartesia, 3 Inworld, or none), or
 * (tenantId null) the platform default. useDefault removes a business's own choice. Agents using a company that is
 * taken away speak with a standard voice of the same gender from the next call.
 */
export async function setPremium(q: Q, actor: Actor, tenantId: string | null, companies: string[], useDefault = false) {
  if (tenantId !== null && (!isUuid(tenantId) || !(await q.query("select 1 from tenants where id=$1", [tenantId])).rowCount)) throw new UserError("Unknown tenant.");
  const key = tenantId ? premiumKey(tenantId) : PREMIUM_DEFAULT_KEY;
  const premium = PREMIUM_ALL.filter(c => companies.includes(c));
  if (useDefault && tenantId) await q.query("delete from platform_settings where key=$1", [key]);
  else await q.query("insert into platform_settings(key,value) values ($1,$2::jsonb) on conflict (key) do update set value=$2::jsonb, updated_at=now()", [key, JSON.stringify(premium)]);
  await writeAudit(q, { ...actor, tenantId }, "admin.premium_voice", tenantId ? "tenant" : "platform", tenantId, useDefault && tenantId ? { premium: "default" } : { premium });
}

/** The super admin's call limit for one business, or null when its pack's limit applies. */
export async function concurrencySetting(q: Q, tenantId: string): Promise<number | null> {
  const v = (await q.query("select value from platform_settings where key=$1", [concurrencyKey(tenantId)])).rows[0]?.value;
  return typeof v === "number" ? v : null;
}

/** How many calls one business may have in progress at once. Empty goes back to the pack's limit. */
export async function setTenantConcurrency(q: Q, actor: Actor, tenantId: string, limit: string) {
  if (!isUuid(tenantId) || !(await q.query("select 1 from tenants where id=$1", [tenantId])).rowCount) throw new UserError("Unknown tenant.");
  const key = concurrencyKey(tenantId);
  const n = String(limit).trim() === "" ? null : int(limit, "Calls at once", 1, 1000);
  if (n === null) await q.query("delete from platform_settings where key=$1", [key]);
  else await q.query("insert into platform_settings(key,value) values ($1,$2::jsonb) on conflict (key) do update set value=$2::jsonb, updated_at=now()", [key, JSON.stringify(n)]);
  await writeAudit(q, { ...actor, tenantId }, "admin.concurrency", "tenant", tenantId, { limit: n });
}

/** Plivo's background noise and voice cancellation for one business: its strength, or null when off. */
export async function noiseCancelSetting(q: Q, tenantId: string): Promise<number | null> {
  const v = (await q.query("select value from platform_settings where key=$1", [noiseCancelKey(tenantId)])).rows[0]?.value;
  return typeof v === "number" ? v : null;
}

/** Switches Plivo's noise cancellation on at a strength (60 to 100), or off ("off"). Applies from the next call. */
export async function setNoiseCancel(q: Q, actor: Actor, tenantId: string, level: string) {
  if (!isUuid(tenantId) || !(await q.query("select 1 from tenants where id=$1", [tenantId])).rowCount) throw new UserError("Unknown tenant.");
  const key = noiseCancelKey(tenantId);
  if (level.trim() === "off") await q.query("delete from platform_settings where key=$1", [key]);
  else {
    const n = int(level.trim() || String(NOISE_CANCEL_DEFAULT), "Strength", NOISE_CANCEL_MIN, NOISE_CANCEL_MAX);
    await q.query("insert into platform_settings(key,value) values ($1,$2::jsonb) on conflict (key) do update set value=$2::jsonb, updated_at=now()", [key, JSON.stringify(n)]);
  }
  await writeAudit(q, { ...actor, tenantId }, "admin.noise_cancellation", "tenant", tenantId, { level: level.trim() === "off" ? null : level.trim() || NOISE_CANCEL_DEFAULT });
}

/** Which AI writes this business's agent replies. "sarvam-105b" is the default and removes the choice. From the next call. */
export async function setLlm(q: Q, actor: Actor, tenantId: string, model: string) {
  if (!isUuid(tenantId) || !(await q.query("select 1 from tenants where id=$1", [tenantId])).rowCount) throw new UserError("Unknown tenant.");
  if (!(LLM_CHOICES as readonly string[]).includes(model)) throw new UserError("Choose an AI model.");
  if (model === "sarvam-105b") await q.query("delete from platform_settings where key=$1", [llmKey(tenantId)]);
  else await q.query("insert into platform_settings(key,value) values ($1,$2::jsonb) on conflict (key) do update set value=$2::jsonb, updated_at=now()", [llmKey(tenantId), JSON.stringify(model)]);
  await writeAudit(q, { ...actor, tenantId }, "admin.llm", "tenant", tenantId, { model });
}

/** How many people one business may have on its team (members plus open invitations). Applies at once. */
export async function setTenantUsers(q: Q, actor: Actor, tenantId: string, limit: string) {
  if (!isUuid(tenantId) || !(await q.query("select 1 from tenants where id=$1", [tenantId])).rowCount) throw new UserError("Unknown tenant.");
  const n = int(String(limit).trim(), "Team members", 1, 1000);
  const r = await q.query("update entitlements set max_users=$2 where tenant_id=$1", [tenantId, n]);
  if (!r.rowCount) throw new UserError("This business has no plan yet. Grant a pack first.");
  await writeAudit(q, { ...actor, tenantId }, "admin.max_users", "tenant", tenantId, { max_users: n });
}

/** The price of short answered calls for one business (empty rupees removes it). Applies to calls that finish from now on. */
export async function setShortCall(q: Q, actor: Actor, tenantId: string, seconds: string, rupees: string) {
  if (!isUuid(tenantId) || !(await q.query("select 1 from tenants where id=$1", [tenantId])).rowCount) throw new UserError("Unknown tenant.");
  const key = shortCallKey(tenantId);
  if (!rupees.trim()) {
    await q.query("delete from platform_settings where key=$1", [key]);
    await writeAudit(q, { ...actor, tenantId }, "admin.short_call_price", "tenant", tenantId, { removed: true });
    return;
  }
  const secs = int(seconds.trim() || "30", "Seconds", 5, 59);
  const paise = Number(rupeesToPaise(rupees, "Price"));
  if (!(paise >= 0) || paise > 100_000) throw new UserError("Enter a price between Rs 0 and Rs 1,000.");
  const value = { seconds: secs, paise };
  await q.query("insert into platform_settings(key,value) values ($1,$2::jsonb) on conflict (key) do update set value=$2::jsonb, updated_at=now()", [key, JSON.stringify(value)]);
  await writeAudit(q, { ...actor, tenantId }, "admin.short_call_price", "tenant", tenantId, value);
}

/** Krisp voice isolation for one business: removes background voices from the caller's audio. Costs about Rs 0.29 a call minute. */
export async function setKrisp(q: Q, actor: Actor, tenantId: string, on: boolean) {
  if (!isUuid(tenantId) || !(await q.query("select 1 from tenants where id=$1", [tenantId])).rowCount) throw new UserError("Unknown tenant.");
  if (on) await q.query("insert into platform_settings(key,value) values ($1,'true'::jsonb) on conflict (key) do update set value='true'::jsonb, updated_at=now()", [krispKey(tenantId)]);
  else await q.query("delete from platform_settings where key=$1", [krispKey(tenantId)]);
  await writeAudit(q, { ...actor, tenantId }, "admin.krisp", "tenant", tenantId, { on });
}

/** Female Telugu voices come from Sarvam and cost more, so the platform admin decides client by client. Off unless set. */
export async function setFemaleTelugu(q: Q, actor: Actor, tenantId: string, on: boolean) {
  if (!isUuid(tenantId) || !(await q.query("select 1 from tenants where id=$1", [tenantId])).rowCount) throw new UserError("Unknown tenant.");
  await q.query("insert into platform_settings(key,value) values ($1,$2::jsonb) on conflict (key) do update set value=$2::jsonb, updated_at=now()", [femaleTeluguKey(tenantId), JSON.stringify(on)]);
  await writeAudit(q, { ...actor, tenantId }, "admin.female_telugu_voice", "tenant", tenantId, { on });
}

/** Manual wallet adjustment: a wallet_transactions row (kind 'adjustment') + balance update, atomically, with a mandatory reason. */
export async function adjustWallet(db: Pool, actor: Actor, tenantId: string, deltaPaise: number, reason: string): Promise<{ balancePaise: number }> {
  if (!isUuid(tenantId)) throw new UserError("Unknown tenant.");
  if (!Number.isSafeInteger(deltaPaise) || deltaPaise === 0) throw new UserError("Enter a non-zero amount.");
  if (Math.abs(deltaPaise) > 10_000_000_00) throw new UserError("That adjustment is too large.");
  const why = cleanName(reason, "A reason", 300);
  return tx(db, async c => {
    const w = (await c.query("select balance_paise from wallets where tenant_id=$1 for update", [tenantId])).rows[0];
    if (!w) throw new UserError("This tenant has no wallet.");
    const bal = Number(w.balance_paise) + deltaPaise;
    const refId = randomUUID();
    await c.query("update wallets set balance_paise=$2 where tenant_id=$1", [tenantId, bal]);
    await c.query("insert into wallet_transactions(tenant_id,amount_paise,kind,ref_type,ref_id,balance_after_paise) values ($1,$2,'adjustment','admin_adjustment',$3,$4)", [tenantId, deltaPaise, refId, bal]);
    await writeAudit(c, { ...actor, tenantId }, "admin.wallet_adjust", "wallet", tenantId, { delta_paise: deltaPaise, balance_after_paise: bal, reason: why, ref_id: refId });
    return { balancePaise: bal };
  });
}

/** Packs an admin can grant (active, any product). */
export async function grantablePacks(q: Q): Promise<{ id: string; product: string; name: string; price_paise: string }[]> {
  return (await q.query("select k.id, p.name as product, k.name, k.price_paise from packs k join products p on p.id=k.product_id where k.active order by p.name, k.price_paise")).rows;
}

/**
 * Give a tenant a one-year pack without payment (pilot, demo, owner testing, offline payment). Same term and entitlement as a
 * paid purchase; refused while a term for that product is already running. Audited with the reason.
 */
export async function grantPack(db: Pool, actor: Actor, tenantId: string, packId: string, reason: string, now = new Date()): Promise<{ endsAt: Date }> {
  if (!isUuid(tenantId)) throw new UserError("Unknown tenant.");
  if (!isUuid(packId)) throw new UserError("Choose a pack.");
  const why = cleanName(reason, "A reason", 300);
  return tx(db, async c => {
    if (!(await c.query("select 1 from tenants where id=$1 for update", [tenantId])).rowCount) throw new UserError("Unknown tenant.");
    const pack = (await c.query("select id, product_id, name from packs where id=$1 and active", [packId])).rows[0];
    if (!pack) throw new UserError("That pack does not exist or is switched off.");
    if (await coveringSubscription(c, tenantId, pack.product_id, now)) throw new UserError("This tenant already has a running term for that product.");
    const sub = await startTerm(c, { tenantId, productId: pack.product_id, packId, extraAgents: 0, now });
    await writeAudit(c, { ...actor, tenantId }, "admin.pack_grant", "subscription", sub.id, { pack_id: packId, pack: pack.name, ends_at: sub.ends_at, reason: why });
    return { endsAt: new Date(sub.ends_at) };
  });
}

/* ---------------- packs / add-ons / rate cards ---------------- */
export interface PackInput { name: string; pricePaise: number | string; maxActiveAgents: number | string; maxUsers: number | string; maxConcurrent: number | string; bundledUnits: number | string; includedNumbers?: number | string; active: boolean }
export async function updatePack(q: Q, actor: Actor, id: string, i: PackInput) {
  if (!isUuid(id)) throw new UserError("Unknown pack.");
  const v = [cleanName(i.name, "Pack name", 60), int(i.pricePaise, "Price", 0), int(i.maxActiveAgents, "Active agents"), int(i.maxUsers, "Users"), int(i.maxConcurrent, "Concurrent calls"), int(i.bundledUnits, "Bundled units")];
  const included = i.includedNumbers === undefined ? null : int(i.includedNumbers, "Included numbers", 0, 100);   // omitted = unchanged
  const r = await q.query("update packs set name=$2, price_paise=$3, max_active_agents=$4, max_users=$5, max_concurrent=$6, bundled_units=$7, active=$8, included_numbers=coalesce($9, included_numbers) where id=$1", [id, ...v, !!i.active, included]);
  if (!r.rowCount) throw new UserError("Unknown pack.");
  await writeAudit(q, actor, "admin.pack_update", "pack", id, { name: v[0], price_paise: v[1], max_active_agents: v[2], max_users: v[3], max_concurrent: v[4], bundled_units: v[5], active: !!i.active, included_numbers: included });
}
export async function createPack(q: Q, actor: Actor, productId: string, slug: string, i: PackInput) {
  if (!isUuid(productId)) throw new UserError("Choose a product.");
  const s = String(slug).trim().toLowerCase();
  if (!/^[a-z][a-z0-9_-]{1,30}$/.test(s)) throw new UserError("Slug: lowercase letters, digits, - or _ (2-31 characters).");
  const dup = await q.query("select 1 from packs where product_id=$1 and slug=$2", [productId, s]);
  if (dup.rowCount) throw new UserError("A pack with this slug already exists for the product.");
  const id = (await q.query("insert into packs(product_id,slug,name,price_paise,max_active_agents,max_users,max_concurrent,bundled_units,active,included_numbers) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id",
    [productId, s, cleanName(i.name, "Pack name", 60), int(i.pricePaise, "Price"), int(i.maxActiveAgents, "Active agents"), int(i.maxUsers, "Users"), int(i.maxConcurrent, "Concurrent calls"), int(i.bundledUnits, "Bundled units"), !!i.active, int(i.includedNumbers ?? 0, "Included numbers", 0, 100)])).rows[0].id as string;
  await writeAudit(q, actor, "admin.pack_create", "pack", id, { slug: s });
  return id;
}
export async function updateAddon(q: Q, actor: Actor, id: string, i: { name: string; extraAgents: number | string; pricePaise: number | string }) {
  if (!isUuid(id)) throw new UserError("Unknown add-on.");
  const v = [cleanName(i.name, "Add-on name", 80), int(i.extraAgents, "Extra agents", 1, 1000), int(i.pricePaise, "Price")];
  const r = await q.query("update pack_addons set name=$2, extra_agents=$3, price_paise=$4 where id=$1", [id, ...v]);
  if (!r.rowCount) throw new UserError("Unknown add-on.");
  await writeAudit(q, actor, "admin.addon_update", "pack_addon", id, { name: v[0], extra_agents: v[1], price_paise: v[2] });
}
export const ADDON_KINDS = { agent: "Extra agents", landline: "Landline number", mobile: "Mobile number" } as const;
export async function createAddon(q: Q, actor: Actor, productId: string, i: { name: string; extraAgents: number | string; pricePaise: number | string; kind?: string }) {
  if (!isUuid(productId)) throw new UserError("Choose a product.");
  const kind = i.kind || "agent";
  if (!(kind in ADDON_KINDS)) throw new UserError("Choose an add-on type.");
  const id = (await q.query("insert into pack_addons(product_id,name,extra_agents,price_paise,kind) values ($1,$2,$3,$4,$5) returning id",
    [productId, cleanName(i.name, "Add-on name", 80), kind === "agent" ? int(i.extraAgents, "Extra agents", 1, 1000) : 1, int(i.pricePaise, "Price"), kind])).rows[0].id as string;
  await writeAudit(q, actor, "admin.addon_create", "pack_addon", id, {});
  return id;
}
export interface RateInput { ratePaise: number | string; floorPaise: number | string; pulseSeconds: number | string; chargeUnanswered: boolean }
export async function saveRateCard(q: Q, actor: Actor, i: RateInput & { id?: string; productId: string; packId?: string | null; tenantId?: string | null }) {
  if (!isUuid(i.productId)) throw new UserError("Choose a product.");
  const packId = i.packId && isUuid(i.packId) ? i.packId : null; const tenantId = i.tenantId && isUuid(i.tenantId) ? i.tenantId : null;
  const v = [int(i.ratePaise, "Rate", 0, 10_000_000), int(i.floorPaise, "Floor", 0, 10_000_000), int(i.pulseSeconds, "Pulse seconds", 1, 3600), !!i.chargeUnanswered];
  if (Number(v[1]) > Number(v[0])) throw new UserError("The floor cannot be higher than the rate.");
  let id = i.id;
  if (id) {
    if (!isUuid(id)) throw new UserError("Unknown rate card.");
    const r = await q.query("update rate_cards set rate_paise=$2, floor_paise=$3, pulse_seconds=$4, charge_unanswered=$5 where id=$1", [id, ...v]);
    if (!r.rowCount) throw new UserError("Unknown rate card.");
  } else {
    id = (await q.query("insert into rate_cards(tenant_id,pack_id,product_id,rate_paise,floor_paise,pulse_seconds,charge_unanswered) values ($1,$2,$3,$4,$5,$6,$7) returning id", [tenantId, packId, i.productId, ...v])).rows[0].id as string;
  }
  await writeAudit(q, { ...actor, tenantId }, "admin.rate_card_save", "rate_card", id, { rate_paise: v[0], floor_paise: v[1], pulse_seconds: v[2], charge_unanswered: v[3], pack_id: packId });
  return id;
}
export async function deleteRateCard(q: Q, actor: Actor, id: string) {
  if (!isUuid(id)) throw new UserError("Unknown rate card.");
  const r = await q.query("delete from rate_cards where id=$1 returning tenant_id", [id]);
  if (!r.rowCount) throw new UserError("Unknown rate card.");
  await writeAudit(q, { ...actor, tenantId: r.rows[0].tenant_id }, "admin.rate_card_delete", "rate_card", id);
}

/* ---------------- providers ---------------- */
export async function updateProvider(q: Q, actor: Actor, id: string, i: { costPerUnitPaise: number | string; globalConcurrency: number | string; enabled: boolean }) {
  if (!isUuid(id)) throw new UserError("Unknown provider.");
  const v = [int(i.costPerUnitPaise, "Cost per unit"), int(i.globalConcurrency, "Global concurrency", 0, 100_000)];
  const r = await q.query("update provider_configs set cost_per_unit_paise=$2, global_concurrency=$3, enabled=$4 where id=$1 returning provider", [id, ...v, !!i.enabled]);
  if (!r.rowCount) throw new UserError("Unknown provider.");
  await writeAudit(q, actor, "admin.provider_update", "provider_config", id, { provider: r.rows[0].provider, cost_per_unit_paise: v[0], global_concurrency: v[1], enabled: !!i.enabled });
}

/* ---------------- categories / templates ---------------- */
export async function saveCategory(q: Q, actor: Actor, i: { id?: string; slug?: string; name: string; sortOrder: number | string; hidden: boolean }) {
  const name = cleanName(i.name, "Category name", 80); const sort = int(i.sortOrder, "Sort order", -1000, 100000);
  let id = i.id;
  if (id) {
    if (!isUuid(id)) throw new UserError("Unknown category.");
    const r = await q.query("update business_categories set name=$2, sort_order=$3, hidden=$4 where id=$1", [id, name, sort, !!i.hidden]);
    if (!r.rowCount) throw new UserError("Unknown category.");
  } else {
    const slug = String(i.slug ?? "").trim().toLowerCase();
    if (!/^[a-z][a-z0-9_]{1,40}$/.test(slug)) throw new UserError("Slug: lowercase letters, digits and _ (2-41 characters).");
    if ((await q.query("select 1 from business_categories where slug=$1", [slug])).rowCount) throw new UserError("A category with this slug already exists.");
    id = (await q.query("insert into business_categories(slug,name,sort_order,hidden) values ($1,$2,$3,$4) returning id", [slug, name, sort, !!i.hidden])).rows[0].id as string;
  }
  await writeAudit(q, actor, "admin.category_save", "business_category", id, { name, hidden: !!i.hidden });
  return id;
}
export async function saveTemplate(q: Q, actor: Actor, i: { id?: string; categoryId?: string; productId?: string; name: string; description?: string; specJson?: string; sortOrder: number | string; hidden: boolean }) {
  const name = cleanName(i.name, "Template name", 120); const sort = int(i.sortOrder, "Sort order", -1000, 100000);
  let spec: unknown;
  if (i.specJson !== undefined && i.specJson.trim() !== "") {
    try { spec = JSON.parse(i.specJson); } catch { throw new UserError("Template spec is not valid JSON."); }
    if (typeof spec !== "object" || spec === null || Array.isArray(spec)) throw new UserError("Template spec must be a JSON object.");
  }
  let id = i.id;
  if (id) {
    if (!isUuid(id)) throw new UserError("Unknown template.");
    const r = await q.query("update templates set name=$2, description=$3, sort_order=$4, hidden=$5, spec=coalesce($6::jsonb, spec) where id=$1", [id, name, optText(i.description, 500), sort, !!i.hidden, spec === undefined ? null : JSON.stringify(spec)]);
    if (!r.rowCount) throw new UserError("Unknown template.");
  } else {
    if (!isUuid(i.categoryId) || !isUuid(i.productId)) throw new UserError("Choose a category and product.");
    if (spec === undefined) throw new UserError("Template spec (JSON) is required.");
    id = (await q.query("insert into templates(category_id,product_id,name,description,spec,sort_order,hidden) values ($1,$2,$3,$4,$5,$6,$7) returning id", [i.categoryId, i.productId, name, optText(i.description, 500), JSON.stringify(spec), sort, !!i.hidden])).rows[0].id as string;
  }
  await writeAudit(q, actor, "admin.template_save", "template", id, { name, hidden: !!i.hidden });
  return id;
}

/* ---------------- global DNC ---------------- */
export async function addGlobalDnc(q: Q, actor: Actor, phone: string, reason?: string) {
  const e164 = toE164IN(phone);
  if (!e164) throw new UserError("Enter a valid Indian mobile number.");
  const r = await q.query("insert into dnc_entries(tenant_id,phone,reason) select null,$1,$2 where not exists (select 1 from dnc_entries where tenant_id is null and phone=$1) returning id", [e164, optText(reason, 200)]);
  if (!r.rowCount) throw new UserError("That number is already on the global list.");
  await writeAudit(q, actor, "admin.dnc_add", "dnc_entry", r.rows[0].id, { phone: e164 });
}
export async function removeGlobalDnc(q: Q, actor: Actor, id: string) {
  if (!isUuid(id)) throw new UserError("Unknown entry.");
  const r = await q.query("delete from dnc_entries where id=$1 and tenant_id is null returning phone", [id]);
  if (!r.rowCount) throw new UserError("Unknown entry.");
  await writeAudit(q, actor, "admin.dnc_remove", "dnc_entry", id, { phone: r.rows[0].phone });
}

/* ---------------- platform settings: seller details ---------------- */
export async function updateSellerDetails(q: Q, actor: Actor, i: { businessName: string; address: string; gstin?: string | null; stateCode: string; supportEmail?: string | null }) {
  const tax = cleanTaxIdentity(i.stateCode, i.gstin);
  const patch = { business_name: cleanName(i.businessName, "Business name"), address: optText(i.address, 500) ?? "", gstin: tax.gstin ?? "", state_code: tax.stateCode, state_name: GST_STATES[tax.stateCode], support_email: optText(i.supportEmail, 120) ?? "" };
  await q.query("insert into platform_settings(key,value) values ('billing',$1::jsonb) on conflict (key) do update set value = platform_settings.value || $1::jsonb, updated_at=now()", [JSON.stringify(patch)]);
  await writeAudit(q, actor, "admin.seller_update", "platform_settings", "billing", patch);
}

/* ---------------- audit viewer ---------------- */
export async function queryAudit(q: Q, f: { tenantId?: string; action?: string; actorId?: string; impersonatedOnly?: boolean; limit?: number; offset?: number }) {
  const p: unknown[] = []; const w: string[] = [];
  if (f.tenantId && isUuid(f.tenantId)) { p.push(f.tenantId); w.push(`a.tenant_id=$${p.length}`); }
  if (f.actorId && isUuid(f.actorId)) { p.push(f.actorId); w.push(`a.actor_id=$${p.length}`); }
  if (f.action?.trim()) { p.push(`${f.action.trim().replace(/[%_\\]/g, "\\$&")}%`); w.push(`a.action like $${p.length}`); }
  if (f.impersonatedOnly) w.push("a.impersonating_admin_id is not null");
  p.push(Math.min(f.limit ?? 100, 500)); p.push(f.offset ?? 0);
  return (await q.query(`select a.*, t.name as tenant_name from audit_logs a left join tenants t on t.id=a.tenant_id ${w.length ? "where " + w.join(" and ") : ""} order by a.created_at desc, a.id limit $${p.length - 1} offset $${p.length}`, p)).rows;
}

/* ---------------- phone numbers ---------------- */
/** A platform number in E.164: +91 and 10 digits (mobile, landline with STD code, or 140/1600 series). */
export function platformNumberE164(raw: string): string | null {
  let d = String(raw ?? "").replace(/[^\d+]/g, "");
  if (d.startsWith("+91")) d = d.slice(3); else if (d.startsWith("0091")) d = d.slice(4); else if (d.startsWith("91") && d.length === 12) d = d.slice(2); else if (d.startsWith("0") && d.length === 11) d = d.slice(1);
  return /^[1-9]\d{9}$/.test(d) ? `+91${d}` : null;
}
export const NUMBER_TYPES = ["landline", "mobile"] as const;
export const NUMBER_PROVIDERS = ["plivo", "sarvam", "mock"] as const;
export const NUMBER_DIRECTIONS = ["both", "inbound", "outbound"] as const;

/** Every allotted number and the business holding it. */
export async function allottedNumbers(db: Pool): Promise<Map<string, string>> {
  const r = await db.query("select p.e164, t.name from phone_numbers p join tenants t on t.id=p.tenant_id");
  return new Map(r.rows.map(x => [x.e164 as string, x.name as string]));
}

/**
 * Give a tenant a phone number. The calling plan allows `max_landlines` landlines and `max_mobiles` mobiles (pack's
 * included numbers plus add-ons); going over needs `overAllowance` and a reason, both audited.
 */
export async function addTenantNumber(db: Pool, actor: Actor, tenantId: string,
  i: { e164: string; numberType: string; provider: string; direction: string; overAllowance?: boolean; reason?: string }): Promise<void> {
  if (!isUuid(tenantId)) throw new UserError("Unknown tenant.");
  const e164 = platformNumberE164(i.e164);
  if (!e164) throw new UserError("Enter the number as +91 and 10 digits.");
  const type = i.numberType as (typeof NUMBER_TYPES)[number], provider = i.provider as (typeof NUMBER_PROVIDERS)[number], direction = i.direction as (typeof NUMBER_DIRECTIONS)[number];
  if (!NUMBER_TYPES.includes(type)) throw new UserError("Choose landline or mobile.");
  if (!NUMBER_PROVIDERS.includes(provider)) throw new UserError("Choose a provider.");
  if (!NUMBER_DIRECTIONS.includes(direction)) throw new UserError("Choose a direction.");
  const reason = optText(i.reason, 200);
  await tx(db, async (c) => {
    if (!(await c.query("select 1 from tenants where id=$1 for update", [tenantId])).rowCount) throw new UserError("Unknown tenant.");
    if ((await c.query("select 1 from phone_numbers where e164=$1", [e164])).rowCount) throw new UserError("That number is already in use.");
    const ent = (await c.query("select e.max_landlines, e.max_mobiles from entitlements e join products p on p.id=e.product_id where e.tenant_id=$1 and p.slug='calling'", [tenantId])).rows[0];
    const allowed = type === "mobile" ? Number(ent?.max_mobiles ?? 0) : Number(ent?.max_landlines ?? 0);
    const used = Number((await c.query("select count(*) from phone_numbers where tenant_id=$1 and number_type=$2", [tenantId, type])).rows[0].count);
    const over = used >= allowed;
    if (over && !i.overAllowance) throw new UserError(`The plan allows ${allowed} ${type} number(s) and ${used} are in use. Tick "over the plan's allowance" to add it anyway.`);
    if (over && !reason) throw new UserError("Give a reason for going over the plan's allowance.");
    const id = (await c.query("insert into phone_numbers(tenant_id,e164,provider,direction,number_type) values ($1,$2,$3,$4,$5) returning id",
      [tenantId, e164, provider, direction, type])).rows[0].id as string;
    await writeAudit(c, { ...actor, tenantId }, "admin.phone_number_add", "phone_number", id, { e164, number_type: type, provider, direction, over_allowance: over, reason });
  });
}
export async function removeTenantNumber(db: Pool, actor: Actor, tenantId: string, numberId: string): Promise<void> {
  if (!isUuid(tenantId) || !isUuid(numberId)) throw new UserError("Unknown number.");
  const r = await db.query("delete from phone_numbers where id=$1 and tenant_id=$2 returning e164", [numberId, tenantId]);
  if (!r.rowCount) throw new UserError("Unknown number.");
  await writeAudit(db, { ...actor, tenantId }, "admin.phone_number_remove", "phone_number", numberId, { e164: r.rows[0].e164 });
}
