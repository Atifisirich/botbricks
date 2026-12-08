import type { Queryable } from "./db";
import type { InvoiceRow } from "./invoices";
import { accessState, daysLeft, type Access } from "./pure";
import { loadSettings } from "./settings";

/** Every read below takes tenantId from the caller's session and puts it in the WHERE clause. */
export interface TenantSubscriptionView {
  id: string; productId: string; productName: string; packName: string; packSlug: string; extraAgents: number; startsAt: Date; endsAt: Date; autoRenew: boolean;
  daysLeft: number; access: Access; pendingPackName: string | null; pendingExtraAgents: number | null;
  extraLandlines: number; mobileNumbers: number; pendingExtraLandlines: number | null; pendingMobileNumbers: number | null;
  entitlement: { maxActiveAgents: number; maxUsers: number; maxConcurrent: number; bundledRemaining: number; maxLandlines: number; maxMobiles: number } | null;
}
export interface BillingOverview {
  subscriptions: TenantSubscriptionView[];
  wallet: { balancePaise: number; creditLimitPaise: number; lowThresholdPaise: number };
  transactions: { id: string; amountPaise: number; kind: string; balanceAfterPaise: number | null; createdAt: Date; refType: string | null }[];
  invoices: { id: string; number: string; kind: string; totalPaise: number; taxablePaise: number; issuedAt: Date; description: string | null }[];
  gst: { ratePct: number; mode: "excluded" };
  topupPresetsPaise: number[]; topupMinPaise: number; topupMaxPaise: number;
}

export async function getTenantBillingOverview(q: Queryable, tenantId: string, now: Date, opts: { txLimit?: number } = {}): Promise<BillingOverview> {
  const s = await loadSettings(q);
  const subs = await q.query<any>(
    `select * from (
       select distinct on (s.product_id) s.*, p.name as product_name, k.name as pack_name, k.slug as pack_slug, pk.name as pending_pack_name
         from tenant_subscriptions s join products p on p.id=s.product_id join packs k on k.id=s.pack_id left join packs pk on pk.id=s.pending_pack_id
        where s.tenant_id=$1 and s.status in ('active','expired') order by s.product_id, s.ends_at desc) x order by x.ends_at`, [tenantId]);
  const ents = await q.query<any>("select * from entitlements where tenant_id=$1", [tenantId]);
  // The super admin may have given this business its own call limit, which wins over the pack's.
  const own = (await q.query<any>("select value from platform_settings where key=$1", [`concurrency:${tenantId}`])).rows[0]?.value;
  const callLimit = typeof own === "number" ? own : null;
  const w = (await q.query<any>("select balance_paise, credit_limit_paise, low_threshold_paise from wallets where tenant_id=$1", [tenantId])).rows[0];
  const tx = await q.query<any>("select id, amount_paise, kind, balance_after_paise, created_at, ref_type from wallet_transactions where tenant_id=$1 order by created_at desc, id desc limit $2", [tenantId, opts.txLimit ?? 50]);
  const inv = await q.query<any>("select id, number, kind, total_paise, taxable_paise, issued_at, description from invoices where tenant_id=$1 order by issued_at desc, seq desc limit 100", [tenantId]);
  return {
    subscriptions: subs.rows.map((r: any) => {
      const e = ents.rows.find((x: any) => x.product_id === r.product_id);
      const ends = new Date(r.ends_at);
      return {
        id: r.id, productId: r.product_id, productName: r.product_name, packName: r.pack_name, packSlug: r.pack_slug, extraAgents: r.extra_agents,
        startsAt: new Date(r.starts_at), endsAt: ends, autoRenew: r.auto_renew, daysLeft: daysLeft(ends, now), access: accessState(ends, now, s.graceDays),
        pendingPackName: r.pending_pack_name ?? null, pendingExtraAgents: r.pending_extra_agents ?? null,
        extraLandlines: r.extra_landlines ?? 0, mobileNumbers: r.mobile_numbers ?? 0,
        pendingExtraLandlines: r.pending_extra_landlines ?? null, pendingMobileNumbers: r.pending_mobile_numbers ?? null,
        entitlement: e ? { maxActiveAgents: e.max_active_agents, maxUsers: e.max_users, maxConcurrent: callLimit ?? e.max_concurrent, bundledRemaining: Number(e.bundled_remaining),
          maxLandlines: e.max_landlines ?? 0, maxMobiles: e.max_mobiles ?? 0 } : null,
      };
    }),
    wallet: { balancePaise: Number(w?.balance_paise ?? 0), creditLimitPaise: Number(w?.credit_limit_paise ?? 0), lowThresholdPaise: Number(w?.low_threshold_paise ?? 50000) },
    transactions: tx.rows.map((r: any) => ({ id: r.id, amountPaise: Number(r.amount_paise), kind: r.kind, balanceAfterPaise: r.balance_after_paise === null ? null : Number(r.balance_after_paise), createdAt: new Date(r.created_at), refType: r.ref_type })),
    invoices: inv.rows.map((r: any) => ({ id: r.id, number: r.number, kind: r.kind, totalPaise: Number(r.total_paise), taxablePaise: Number(r.taxable_paise), issuedAt: new Date(r.issued_at), description: r.description })),
    gst: { ratePct: s.gstRatePct, mode: "excluded" },
    topupPresetsPaise: s.topupPresetsPaise, topupMinPaise: s.topupMinPaise, topupMaxPaise: s.topupMaxPaise,
  };
}

/** Packs a tenant can buy (catalogue is platform-wide). Prices are GST-exclusive. */
export async function listPurchasablePacks(q: Queryable) {
  const r = await q.query<any>(
    `select k.id, k.slug, k.name, k.price_paise, k.max_active_agents, k.max_users, k.max_concurrent, k.bundled_units, k.included_numbers, p.name as product_name, p.slug as product_slug,
            (select min(a.price_paise / greatest(a.extra_agents,1)) from pack_addons a where a.product_id=k.product_id and a.kind='agent') as addon_price_paise,
            (select min(a.price_paise) from pack_addons a where a.product_id=k.product_id and a.kind='landline') as landline_price_paise,
            (select min(a.price_paise) from pack_addons a where a.product_id=k.product_id and a.kind='mobile') as mobile_price_paise
       from packs k join products p on p.id=k.product_id where k.active and not k.is_custom and p.launched order by p.sort_order, k.price_paise`);
  return r.rows.map((x: any) => ({ id: x.id as string, slug: x.slug as string, name: x.name as string, productName: x.product_name as string, productSlug: x.product_slug as string,
    pricePaise: Number(x.price_paise), maxActiveAgents: x.max_active_agents as number, maxUsers: x.max_users as number, maxConcurrent: x.max_concurrent as number,
    bundledUnits: Number(x.bundled_units), addonPricePaise: x.addon_price_paise === null ? 0 : Number(x.addon_price_paise),
    includedNumbers: Number(x.included_numbers ?? 0), landlinePricePaise: Number(x.landline_price_paise ?? 0), mobilePricePaise: Number(x.mobile_price_paise ?? 0) }));
}

/** Invoice for a tenant, or null. Tenant scoping is in the query: one tenant can never fetch another's invoice. */
export async function getTenantInvoice(q: Queryable, tenantId: string, invoiceId: string): Promise<{ invoice: InvoiceRow; paymentRef: string | null } | null> {
  const r = await q.query<any>(
    "select i.*, p.provider_payment_id as pay_ref from invoices i left join payments p on p.id=i.payment_id where i.tenant_id=$1 and i.id=$2", [tenantId, invoiceId]);
  const row = r.rows[0]; if (!row) return null;
  const { pay_ref, ...invoice } = row;
  return { invoice: invoice as InvoiceRow, paymentRef: pay_ref ?? null };
}
