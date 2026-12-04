import { randomBytes } from "node:crypto";
import type { Clock, Db } from "./db";
import { systemClock } from "./db";
import type { PaymentProvider } from "./provider";
import { gstFor, planChange, planPricePaise, RENEWAL_WINDOW_DAYS, type CurrentPlan } from "./pure";
import { loadSettings } from "./settings";
import { addonPricePaise, getPack, latestSubscription, scheduleDowngrade } from "./subscriptions";

export interface BillingDeps { db: Db; provider: PaymentProvider; clock?: Clock }
export type Fail = { ok: false; error: string };
export interface StartedOrder {
  ok: true; orderId: string; amountPaise: number; keyId: string; isTest: boolean; description: string; purpose: "topup" | "pack" | "upgrade" | "renewal";
  basePaise: number; gstPaise: number; gstIncluded: false;
}
export type StartResult = StartedOrder | { ok: true; scheduled: true; message: string } | Fail;

const MIN_ORDER_PAISE = 100; // Razorpay minimum
const MAX_EXTRA_AGENTS = 50;
const newReceipt = (now: Date) => `bb_${now.getTime().toString(36)}_${randomBytes(5).toString("hex")}`;

async function tenantState(db: Db, tenantId: string) {
  const r = await db.query<{ state_code: string | null }>("select state_code from tenants where id=$1", [tenantId]);
  return r.rows[0] ? { stateCode: r.rows[0].state_code } : null;
}

/** Wallet top-up. The chosen amount is what lands in the wallet (GST-exclusive); 18% GST is added to what is charged. */
export async function startTopup(d: BillingDeps, i: { tenantId: string; creditPaise: unknown; requestedBy?: string | null }): Promise<StartResult> {
  const now = (d.clock ?? systemClock)();
  const s = await loadSettings(d.db);
  const credit = Number(i.creditPaise);
  if (!Number.isInteger(credit) || credit < s.topupMinPaise || credit > s.topupMaxPaise) return { ok: false, error: "Choose a valid top-up amount." };
  const t = await tenantState(d.db, i.tenantId);
  if (!t) return { ok: false, error: "Tenant not found." };
  const gst = gstFor(credit, s.stateCode, t.stateCode, s.gstRatePct);
  if (gst.totalPaise < MIN_ORDER_PAISE) return { ok: false, error: "This amount is too small to pay online." };
  const order = await d.provider.createOrder({ amountPaise: gst.totalPaise, receipt: newReceipt(now), notes: { tenant_id: i.tenantId, purpose: "topup", app: "botbricks" } });
  await d.db.query(
    `insert into payments(tenant_id,provider,provider_order_id,purpose,base_paise,gst_paise,total_paise,requested_by,created_at) values ($1,$2,$3,'topup',$4,$5,$6,$7,$8)`,
    [i.tenantId, d.provider.name, order.id, gst.taxablePaise, gst.totalPaise - gst.taxablePaise, gst.totalPaise, i.requestedBy ?? null, now]);
  return { ok: true, orderId: order.id, amountPaise: gst.totalPaise, keyId: d.provider.publicKey, isTest: d.provider.isTest, description: "Wallet top-up", purpose: "topup", basePaise: gst.taxablePaise, gstPaise: gst.totalPaise - gst.taxablePaise, gstIncluded: false };
}

/** Buy, renew or change a yearly pack. Downgrades are scheduled for renewal and return without an order. */
export async function startPackPurchase(d: BillingDeps, i: { tenantId: string; packId: string; extraAgents?: number; requestedBy?: string | null }): Promise<StartResult> {
  const now = (d.clock ?? systemClock)();
  const extra = i.extraAgents ?? 0;
  if (!Number.isInteger(extra) || extra < 0 || extra > MAX_EXTRA_AGENTS) return { ok: false, error: "Invalid number of extra agents." };
  const pack = await getPack(d.db, i.packId);
  if (!pack || !pack.active) return { ok: false, error: "Pack not found." };
  if (pack.is_custom) return { ok: false, error: "Enterprise plans are set up by our team. Contact us." };
  const addon = await addonPricePaise(d.db, pack.product_id);
  if (extra > 0 && addon <= 0) return { ok: false, error: "Extra agents are not available for this product." };
  const t = await tenantState(d.db, i.tenantId);
  if (!t) return { ok: false, error: "Tenant not found." };
  const s = await loadSettings(d.db);

  const target = { packId: pack.id, extraAgents: extra, pricePaise: planPricePaise({ packPricePaise: Number(pack.price_paise), extraAgents: extra, addonPricePaise: addon }) };
  const sub = await latestSubscription(d.db, i.tenantId, pack.product_id);
  let current: CurrentPlan | null = null;
  if (sub) {
    const cp = await getPack(d.db, sub.pack_id);
    current = {
      packId: sub.pack_id, extraAgents: sub.extra_agents, startsAt: sub.starts_at, endsAt: sub.ends_at,
      pricePaise: planPricePaise({ packPricePaise: Number(cp!.price_paise), extraAgents: sub.extra_agents, addonPricePaise: addon }),
    };
  }
  let change = planChange(current, target, now);
  // Renewing into a scheduled downgrade is a renewal, not a new downgrade.
  if (sub && current && change.kind === "downgrade" && sub.pending_pack_id === target.packId && (sub.pending_extra_agents ?? 0) === extra
      && current.endsAt.getTime() - now.getTime() <= RENEWAL_WINDOW_DAYS * 86_400_000) change = { kind: "renew", payPaise: target.pricePaise };

  if (change.kind === "none") return { ok: false, error: change.reason };
  if (change.kind === "downgrade") {
    await scheduleDowngrade(d.db, i.tenantId, pack.product_id, pack.id, extra, now);
    return { ok: true, scheduled: true, message: "Your plan will change at renewal. Nothing to pay now." };
  }
  const gst = gstFor(change.payPaise, s.stateCode, t.stateCode, s.gstRatePct);
  if (gst.totalPaise < MIN_ORDER_PAISE) return { ok: false, error: "The pro-rated amount is too small to charge. Please wait for renewal or contact us." };
  const purpose = change.kind === "new" ? "pack" : change.kind === "renew" ? "renewal" : "upgrade";
  const order = await d.provider.createOrder({ amountPaise: gst.totalPaise, receipt: newReceipt(now), notes: { tenant_id: i.tenantId, purpose, pack: pack.slug, app: "botbricks" } });
  await d.db.query(
    `insert into payments(tenant_id,provider,provider_order_id,purpose,product_id,pack_id,extra_agents,from_pack_id,base_paise,gst_paise,total_paise,requested_by,created_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [i.tenantId, d.provider.name, order.id, purpose, pack.product_id, pack.id, extra, current?.packId ?? null, gst.taxablePaise, gst.totalPaise - gst.taxablePaise, gst.totalPaise, i.requestedBy ?? null, now]);
  return { ok: true, orderId: order.id, amountPaise: gst.totalPaise, keyId: d.provider.publicKey, isTest: d.provider.isTest, purpose, description: `${pack.name} pack${extra ? ` + ${extra} extra agent(s)` : ""} (${purpose})`, basePaise: gst.taxablePaise, gstPaise: gst.totalPaise - gst.taxablePaise, gstIncluded: false };
}
