import type { Queryable } from "./db";
import { paiseToDecimal } from "./pure";

/** Super-admin finance. Revenue is GST-exclusive. Wallet top-ups are NOT revenue (prepaid liability); usage deductions are. */
export interface FinanceRow {
  month: string;            // 'YYYY-MM' in IST
  tenantId: string; tenantName: string; productId: string; productSlug: string; productName: string;
  packRevenuePaise: number; usageRevenuePaise: number; providerCostPaise: number; minutes: number; units: number;
}
export interface FinanceTotals {
  packRevenuePaise: number; usageRevenuePaise: number; revenuePaise: number; providerCostPaise: number;
  grossMarginPaise: number; grossMarginPct: number | null; usageMarginPaise: number; usageMarginPct: number | null; minutes: number; units: number;
}
export type FinanceGroup = "tenant" | "product" | "month" | "tenant_product";
export interface FinanceGroupRow extends FinanceTotals { key: string; label: string; tenantId?: string; productId?: string; month?: string }

export interface FinanceQuery { from: Date; to: Date; tenantId?: string | null; productId?: string | null }

/** Raw rows by (month, tenant, product). Range is [from, to). */
export async function financeRows(q: Queryable, f: FinanceQuery): Promise<FinanceRow[]> {
  const r = await q.query<any>(
    `with pack as (
       select to_char(p.paid_at at time zone 'Asia/Kolkata','YYYY-MM') as month, p.tenant_id, p.product_id, sum(p.base_paise)::bigint as pack_rev
         from payments p where p.status='paid' and p.purpose in ('pack','renewal','upgrade') and p.paid_at >= $1 and p.paid_at < $2
          and ($3::uuid is null or p.tenant_id=$3) and ($4::uuid is null or p.product_id=$4) group by 1,2,3),
     usage as (
       select to_char(u.created_at at time zone 'Asia/Kolkata','YYYY-MM') as month, u.tenant_id, u.product_id, sum(u.amount_paise)::bigint as usage_rev,
              sum(u.provider_cost_paise)::bigint as cost, sum(case when u.unit='minute' then u.billed_units else 0 end) as minutes, sum(u.billed_units) as units
         from usage_records u where u.created_at >= $1 and u.created_at < $2
          and ($3::uuid is null or u.tenant_id=$3) and ($4::uuid is null or u.product_id=$4) group by 1,2,3)
     select coalesce(a.month,b.month) as month, coalesce(a.tenant_id,b.tenant_id) as tenant_id, coalesce(a.product_id,b.product_id) as product_id,
            t.name as tenant_name, pr.slug as product_slug, pr.name as product_name,
            coalesce(a.pack_rev,0) as pack_rev, coalesce(b.usage_rev,0) as usage_rev, coalesce(b.cost,0) as cost, coalesce(b.minutes,0) as minutes, coalesce(b.units,0) as units
       from pack a full join usage b on a.month=b.month and a.tenant_id=b.tenant_id and a.product_id=b.product_id
       join tenants t on t.id=coalesce(a.tenant_id,b.tenant_id) join products pr on pr.id=coalesce(a.product_id,b.product_id)
      order by 1, t.name, pr.sort_order`, [f.from, f.to, f.tenantId ?? null, f.productId ?? null]);
  return r.rows.map((x: any) => ({ month: x.month, tenantId: x.tenant_id, tenantName: x.tenant_name, productId: x.product_id, productSlug: x.product_slug, productName: x.product_name,
    packRevenuePaise: Number(x.pack_rev), usageRevenuePaise: Number(x.usage_rev), providerCostPaise: Number(x.cost), minutes: Number(x.minutes), units: Number(x.units) }));
}

/** Percentage to 2 dp from integers (no float money): margin*100/revenue, null when there is no revenue. */
export const pct = (num: number, den: number): number | null => (den > 0 ? Math.round((num * 10000) / den) / 100 : null);

export function totalsOf(rows: Pick<FinanceRow, "packRevenuePaise" | "usageRevenuePaise" | "providerCostPaise" | "minutes" | "units">[]): FinanceTotals {
  let pack = 0, usage = 0, cost = 0, minutes = 0, units = 0;
  for (const r of rows) { pack += r.packRevenuePaise; usage += r.usageRevenuePaise; cost += r.providerCostPaise; minutes += r.minutes; units += r.units; }
  const revenue = pack + usage;
  return { packRevenuePaise: pack, usageRevenuePaise: usage, revenuePaise: revenue, providerCostPaise: cost, grossMarginPaise: revenue - cost, grossMarginPct: pct(revenue - cost, revenue),
    usageMarginPaise: usage - cost, usageMarginPct: pct(usage - cost, usage), minutes, units };
}

export function groupFinance(rows: FinanceRow[], by: FinanceGroup): FinanceGroupRow[] {
  const m = new Map<string, { label: string; rows: FinanceRow[]; tenantId?: string; productId?: string; month?: string }>();
  for (const r of rows) {
    const k = by === "tenant" ? r.tenantId : by === "product" ? r.productId : by === "month" ? r.month : `${r.tenantId}|${r.productId}`;
    const label = by === "tenant" ? r.tenantName : by === "product" ? r.productName : by === "month" ? r.month : `${r.tenantName} / ${r.productName}`;
    const g = m.get(k) ?? { label, rows: [], ...(by === "tenant" || by === "tenant_product" ? { tenantId: r.tenantId } : {}), ...(by === "product" || by === "tenant_product" ? { productId: r.productId } : {}), ...(by === "month" ? { month: r.month } : {}) };
    g.rows.push(r); m.set(k, g);
  }
  return [...m.entries()].map(([key, g]) => ({ key, label: g.label, tenantId: g.tenantId, productId: g.productId, month: g.month, ...totalsOf(g.rows) }))
    .sort((a, b) => (by === "month" ? a.key.localeCompare(b.key) : b.revenuePaise - a.revenuePaise));
}

export interface DueRow { tenantId: string; tenantName: string; duesPaise: number; balancePaise: number; creditLimitPaise: number }
/** Outstanding dues: tenants whose wallet is negative (running calls finish, balance can dip below zero). */
export async function outstandingDues(q: Queryable): Promise<DueRow[]> {
  const r = await q.query<any>("select w.tenant_id, t.name, w.balance_paise, w.credit_limit_paise from wallets w join tenants t on t.id=w.tenant_id where w.balance_paise < 0 order by w.balance_paise");
  return r.rows.map((x: any) => ({ tenantId: x.tenant_id, tenantName: x.name, duesPaise: -Number(x.balance_paise), balancePaise: Number(x.balance_paise), creditLimitPaise: Number(x.credit_limit_paise) }));
}

export interface RenewalRow { tenantId: string; tenantName: string; productName: string; packName: string; endsAt: Date; daysLeft: number; pricePaise: number; extraAgents: number }
/** Latest term per tenant+product ending within `days`. */
export async function upcomingRenewals(q: Queryable, now: Date, days = 60): Promise<RenewalRow[]> {
  const r = await q.query<any>(
    `select * from (select distinct on (s.tenant_id, s.product_id) s.tenant_id, t.name as tenant_name, p.name as product_name, k.name as pack_name, k.price_paise, s.extra_agents, s.ends_at
        from tenant_subscriptions s join tenants t on t.id=s.tenant_id join products p on p.id=s.product_id join packs k on k.id=s.pack_id
       where s.status='active' order by s.tenant_id, s.product_id, s.ends_at desc) x
      where x.ends_at > $1 and x.ends_at <= $1::timestamptz + make_interval(days => $2) order by x.ends_at`, [now, days]);
  return r.rows.map((x: any) => ({ tenantId: x.tenant_id, tenantName: x.tenant_name, productName: x.product_name, packName: x.pack_name, endsAt: new Date(x.ends_at),
    daysLeft: Math.ceil((new Date(x.ends_at).getTime() - now.getTime()) / 86_400_000), pricePaise: Number(x.price_paise), extraAgents: x.extra_agents }));
}

// ---------- provider cost reference (provider_configs; editable by super admin) ----------
export interface ProviderCost { provider: string; costPerUnitPaise: number; enabled: boolean }
export async function loadProviderCosts(q: Queryable): Promise<ProviderCost[]> {
  const r = await q.query<any>("select provider, cost_per_unit_paise, enabled from provider_configs order by provider");
  return r.rows.map((x: any) => ({ provider: x.provider, costPerUnitPaise: Number(x.cost_per_unit_paise), enabled: x.enabled }));
}
/** Cost of `units` at a configured per-unit cost, rounded to a paisa. */
export const providerCostPaise = (units: number, costPerUnitPaise: number) => Math.round(units * costPerUnitPaise);
/** Per-minute margin preview for a rate: used to warn when a rate leaves no margin over provider cost. */
export function perUnitMargin(ratePaise: number, costPerUnitPaise: number) {
  return { marginPaise: ratePaise - costPerUnitPaise, marginPct: pct(ratePaise - costPerUnitPaise, ratePaise) };
}

// ---------- CSV ----------
const cell = (v: unknown): string => {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`; // spreadsheet formula injection guard
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (header: string[], rows: unknown[][]) => [header, ...rows].map(r => r.map(cell).join(",")).join("\r\n") + "\r\n";

/** CSV in INR rupees (exact, from paise). */
export function financeCsv(rows: FinanceGroupRow[], labelHeader: string): string {
  return toCsv([labelHeader, "pack_revenue_inr", "usage_revenue_inr", "total_revenue_inr", "provider_cost_inr", "gross_margin_inr", "gross_margin_pct", "minutes", "gst_note"],
    rows.map(r => [r.label, paiseToDecimal(r.packRevenuePaise), paiseToDecimal(r.usageRevenuePaise), paiseToDecimal(r.revenuePaise), paiseToDecimal(r.providerCostPaise),
      paiseToDecimal(r.grossMarginPaise), r.grossMarginPct ?? "", r.minutes, "GST excluded"]));
}
