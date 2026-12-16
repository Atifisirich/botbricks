import Link from "next/link";
import { callRates, listBills, getTenantBillingOverview, listPurchasablePacks, loadSettings } from "@botbricks/billing";
import { pool } from "@/lib/db";
import { getSession } from "@/lib/session";
import { getProvider } from "@/lib/billing/deps";
import { KIND_LABEL, dateIst, dateTimeIst, formatCredits, formatInr } from "@/lib/billing/format";
import PayButton from "./PayButton";
import NumbersPicker from "./NumbersPicker";

export const dynamic = "force-dynamic";

const ACCESS_NOTE = { active: "", grace: "Expired: agents are paused. Your data is read-only during the grace period. Renew to resume.", locked: "Expired and past the grace period. Renew to regain access." } as const;

export default async function BillingPage() {
  const session = await getSession();
  const isAdmin = session.role === "tenant_admin";
  const db = pool as never;
  const now = new Date();
  const [ov, packs, settings] = await Promise.all([getTenantBillingOverview(db, session.tenantId, now), listPurchasablePacks(db), loadSettings(db)]);
  const provider = getProvider();
  const [bills, rates] = await Promise.all([listBills(db, session.tenantId, "business"), callRates(db, session.tenantId)]);
  const dueBills = bills.filter(b => b.status === "sent");
  const canPay = isAdmin && !!provider;
  const w = (await pool.query(`select coalesce(sum(amount_paise) filter (where kind in ('adjustment','bonus','grant')),0) as given,
      coalesce(sum(amount_paise) filter (where kind='topup'),0) as added from wallet_transactions where tenant_id=$1`, [session.tenantId])).rows[0] as { given: string; added: string };
  const given = Number(w.given), added = Number(w.added);
  const wallet = { given, added, spent: Math.max(0, given + added - ov.wallet.balancePaise) };
  const low = ov.wallet.balancePaise <= ov.wallet.lowThresholdPaise;

  return (
    <main className="mx-auto max-w-5xl space-y-8 p-6">
      <header className="flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold text-brand-dark">Billing</h1>
        <Link href="/" className="text-sm text-brand underline">Home</Link>
      </header>
      {provider?.isTest && <p className="rounded bg-amber-100 p-2 text-sm text-amber-900">Test mode: no real money is taken.</p>}
      {!provider && <p className="rounded bg-slate-100 p-2 text-sm text-slate-700">Online payment is not set up yet. Contact support to purchase.</p>}
      {!isAdmin && <p className="rounded bg-slate-100 p-2 text-sm text-slate-700">Only a tenant admin can buy packs or top up the wallet.</p>}
      <p className="text-xs text-slate-500">All amounts in INR. Prices are shown <strong>excluding</strong> GST; {settings.gstRatePct}% GST is added at payment (CGST+SGST within Telangana, otherwise IGST).</p>

      {bills.length > 0 && (
        <section aria-labelledby="due">
          <h2 id="due" className="mb-2 text-lg font-medium">{dueBills.length ? "Payment due" : "Bills"}</h2>
          <div className="space-y-3">{bills.map(b => (
            <div key={b.id} className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4 shadow-sm ${b.status === "sent" ? "border-amber-300 bg-amber-50" : "bg-white"}`}>
              <div className="min-w-0"><div className="font-medium">{b.title}</div>
                <div className="text-sm text-slate-600">{b.number}, {b.status === "paid" ? "paid" : `pay by ${dateIst(new Date(b.dueDate))}`}{b.discountPaise ? `. ${b.discountLabel}: ${formatInr(b.discountPaise)} off` : ""}</div></div>
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-lg font-semibold tabular-nums">{formatInr(b.totalPaise)}</span>
                {isAdmin && <a className="text-sm text-brand underline" href={`/billing/bills/${b.id}`}>PDF</a>}
                {b.status === "sent" && <PayButton order={{ kind: "bill", billId: b.id }} label="Pay now" disabled={!canPay} />}
              </div>
            </div>))}</div>
        </section>
      )}

      <section aria-labelledby="plan">
        <h2 id="plan" className="mb-2 text-lg font-medium">Your plan</h2>
        {ov.subscriptions.length === 0 ? <p className="text-sm text-slate-600">No active pack. Choose one below.</p> : (
          <div className="space-y-3">
            {ov.subscriptions.map(s => (
              <div key={s.id} className="rounded-lg border bg-white p-4 shadow-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="font-medium">{s.productName}: {s.packName}{s.extraAgents ? ` + ${s.extraAgents} extra agent(s)` : ""}{s.extraLandlines ? ` + ${s.extraLandlines} extra landline(s)` : ""}{s.mobileNumbers ? ` + ${s.mobileNumbers} mobile number(s)` : ""}</div>
                  <span className={`rounded px-2 py-0.5 text-xs ${s.access === "active" ? "bg-green-100 text-green-800" : "bg-red-100 text-red-800"}`}>{s.access === "active" ? "Active" : s.access === "grace" ? "Expired (read-only)" : "Locked"}</span>
                </div>
                <div className="mt-1 text-sm text-slate-600">{s.access === "active" ? `Renews / expires on ${dateIst(s.endsAt)} (${s.daysLeft} days left)` : `Expired on ${dateIst(s.endsAt)}`}</div>
                {ACCESS_NOTE[s.access] && <p className="mt-1 text-sm text-red-700">{ACCESS_NOTE[s.access]}</p>}
                {s.entitlement && <div className="mt-1 text-sm text-slate-600">{s.entitlement.maxActiveAgents} agents, {s.entitlement.maxUsers} users, {s.entitlement.maxConcurrent} concurrent{s.entitlement.bundledRemaining > 0 ? `, ${s.entitlement.bundledRemaining} bundled minutes left` : ""}{s.entitlement.maxLandlines || s.entitlement.maxMobiles ? `, phone numbers: ${s.entitlement.maxLandlines} landline, ${s.entitlement.maxMobiles} mobile` : ""}</div>}
                {s.pendingPackName && <div className="mt-1 text-sm text-amber-800">Scheduled at renewal: {s.pendingPackName}{s.pendingExtraAgents ? ` + ${s.pendingExtraAgents} extra` : ""}{s.pendingExtraLandlines ? ` + ${s.pendingExtraLandlines} extra landline(s)` : ""}{s.pendingMobileNumbers ? ` + ${s.pendingMobileNumbers} mobile number(s)` : ""}</div>}
                {canPay && s.daysLeft <= 30 && (
                  <div className="mt-2"><PayButton order={{ kind: "pack", packId: packs.find(p => p.slug === s.packSlug && p.productName === s.productName)?.id ?? "", extraAgents: s.extraAgents, extraLandlines: s.extraLandlines, mobileNumbers: s.mobileNumbers }} label="Renew" disabled={!packs.some(p => p.slug === s.packSlug && p.productName === s.productName)} /></div>
                )}
                {(() => {
                  const pack = packs.find(p => p.slug === s.packSlug && p.productName === s.productName);
                  if (!pack || s.access !== "active" || (pack.landlinePricePaise <= 0 && pack.mobilePricePaise <= 0)) return null;
                  return <NumbersPicker packId={pack.id} extraAgents={s.extraAgents} included={pack.includedNumbers} landlines={s.extraLandlines} mobiles={s.mobileNumbers}
                    landlinePaise={pack.landlinePricePaise} mobilePaise={pack.mobilePricePaise} canPay={canPay} />;
                })()}
              </div>
            ))}
          </div>
        )}
      </section>

      <section aria-labelledby="packs">
        <h2 id="packs" className="mb-2 text-lg font-medium">Packs (yearly, GST extra)</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          {packs.map(p => (
            <div key={p.id} className="rounded-lg border bg-white p-4 shadow-sm">
              <div className="font-medium">{p.productName}: {p.name}</div>
              <div className="text-lg">{formatInr(p.pricePaise)} <span className="text-xs text-slate-500">/ year + {settings.gstRatePct}% GST</span></div>
              <ul className="mt-1 text-sm text-slate-600"><li>{p.maxActiveAgents} active agents</li><li>{p.maxUsers} users</li><li>{p.maxConcurrent} concurrent</li>{p.bundledUnits > 0 && <li>{p.bundledUnits} bundled minutes</li>}{p.includedNumbers > 0 && <li>{p.includedNumbers} landline phone number{p.includedNumbers === 1 ? "" : "s"} included</li>}</ul>
              <div className="mt-2"><PayButton order={{ kind: "pack", packId: p.id }} label="Choose" variant="secondary" disabled={!canPay} /></div>
            </div>
          ))}
        </div>
        <p className="mt-2 text-xs text-slate-500">Upgrades mid-year are pro-rated for the remaining term. Downgrades take effect at renewal. Enterprise: contact us.</p>
      </section>

      <section aria-labelledby="wallet">
        <h2 id="wallet" className="mb-2 text-lg font-medium">Wallet</h2>
        <div className="rounded-lg border bg-white p-4 shadow-sm">
          <div className="text-2xl font-semibold">{formatCredits(ov.wallet.balancePaise)}</div>
          {!(session.isTeam && !session.isPlatformAdmin) && <Link href="/billing/spend" className="text-sm font-medium text-brand underline">See where the money went</Link>}
          {low && <p className="text-sm text-red-700">Low balance. New calls stop at zero (running calls finish).</p>}
          <p className="text-xs text-slate-500">{rates.join(" ")} 1 credit = ₹1. GST is added when you pay, and is not part of the credits.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {ov.topupPresetsPaise.map(c => <PayButton key={c} order={{ kind: "topup", creditPaise: c }} label={`Add ${formatCredits(c)} (+ GST)`} variant="secondary" disabled={!canPay} />)}
          </div>
        </div>
        <h3 className="mb-1 mt-4 font-medium">Your balance</h3>
        <dl className="max-w-md divide-y rounded-lg border bg-white text-sm shadow-sm">
          <div className="flex justify-between p-3"><dt>Given by BotBricks</dt><dd>{formatCredits(wallet.given)}</dd></div>
          <div className="flex justify-between p-3"><dt>Added by you</dt><dd>{formatCredits(wallet.added)}</dd></div>
          <div className="flex justify-between p-3"><dt>Spent on calls and messages</dt><dd>{formatCredits(wallet.spent)}</dd></div>
          <div className="flex justify-between p-3 font-medium"><dt>Balance left</dt><dd>{formatCredits(ov.wallet.balancePaise)}</dd></div>
        </dl>
        <p className="mt-2 text-xs text-slate-500">When the balance runs out, add credits above to keep going.</p>
      </section>

      <section aria-labelledby="inv">
        <h2 id="inv" className="mb-2 text-lg font-medium">GST invoices</h2>
        <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b text-slate-500"><th className="py-1">Invoice</th><th>Date</th><th>For</th><th className="text-right">Taxable</th><th className="text-right">Total (incl. GST)</th><th /></tr></thead>
          <tbody>{ov.invoices.map(i => <tr key={i.id} className="border-b"><td className="py-1 font-mono">{i.number}</td><td>{dateIst(i.issuedAt)}</td><td>{i.description}</td><td className="text-right">{formatInr(i.taxablePaise)}</td><td className="text-right">{formatInr(i.totalPaise)}</td>
            <td className="text-right">{isAdmin ? <a className="text-brand underline" href={`/billing/invoices/${i.id}`}>PDF</a> : null}</td></tr>)}
            {ov.invoices.length === 0 && <tr><td colSpan={6} className="py-2 text-slate-500">No invoices yet.</td></tr>}</tbody></table></div>
      </section>
    </main>
  );
}
