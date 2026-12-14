import { notFound } from "next/navigation";
import { loadSettings } from "@botbricks/billing";
import { Shell, Empty, card, first, type SearchParams } from "@/lib/campaigns/ui";
import { getCampaign } from "@/lib/campaigns/service";
import { pool } from "@/lib/db";
import { getSession } from "@/lib/session";
import { formatInr } from "@/lib/billing/format";
import { spendBreakdown, talkTime, type SpendRow } from "@/lib/billing/spend";

export const dynamic = "force-dynamic";
const n = (v: number) => v.toLocaleString("en-IN");

export default async function SpendPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const session = await getSession();
  // The same rule as the home page: team members who are not the platform admin do not see a business's money.
  if (session.isTeam && !session.isPlatformAdmin) notFound();
  const campaignId = first(sp.campaign);
  const campaign = campaignId ? await getCampaign(pool, session.tenantId, campaignId, session.branchIds) : null;
  if (campaignId && !campaign) notFound();
  const [s, settings] = await Promise.all([
    spendBreakdown(pool, session.tenantId, { campaignId, branchIds: session.branchIds }),
    loadSettings(pool as never),
  ]);
  const gst = Math.round((s.total.paise * settings.gstRatePct) / 100);

  const Line = ({ label, r, strong, sub }: { label: string; r: SpendRow; strong?: boolean; sub?: boolean }) => (
    <tr className={`border-b border-slate-100 ${strong ? "font-semibold" : ""}`}>
      <th scope="row" className={`p-3 text-left ${sub ? "pl-8 font-normal text-slate-600" : strong ? "font-semibold" : "font-medium"}`}>{label}</th>
      <td className="p-3 text-right tabular-nums">{n(r.calls)}</td>
      <td className="p-3 text-right tabular-nums whitespace-nowrap">{talkTime(r.seconds)}</td>
      <td className="p-3 text-right tabular-nums">{n(r.minutes)}</td>
      <td className="p-3 text-right tabular-nums whitespace-nowrap">{formatInr(r.paise)}</td>
    </tr>
  );

  return (
    <Shell title="Where the money went" subtitle={campaign ? `Campaign: ${campaign.name}` : "All calls so far"}
      back={campaign ? { href: `/campaigns/${campaignId}`, label: "Back to the campaign" } : { href: "/billing", label: "Billing" }}>
      {s.total.calls === 0 ? <Empty title="No calls yet" /> : (
        <div className="space-y-4">
          <section className="grid gap-3 sm:grid-cols-3" aria-label="Totals">
            <div className={card}><h2 className="text-sm text-slate-500">Spent</h2><p className="text-2xl font-semibold">{formatInr(s.total.paise)}</p>
              <p className="text-xs text-slate-500">excl. GST · {formatInr(s.total.paise + gst)} with {settings.gstRatePct}% GST</p></div>
            <div className={card}><h2 className="text-sm text-slate-500">Calls under {s.shortSeconds} seconds</h2><p className="text-2xl font-semibold">{n(s.short.calls)}</p>
              <p className="text-xs text-slate-500">charged {formatInr(s.short.paise)}</p></div>
            <div className={card}><h2 className="text-sm text-slate-500">Calls of {s.shortSeconds} seconds or more</h2><p className="text-2xl font-semibold">{n(s.longTotal.calls)}</p>
              <p className="text-xs text-slate-500">charged {formatInr(s.longTotal.paise)}</p></div>
          </section>

          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600"><tr>
                <th scope="col" className="p-3 text-left">Call length</th><th scope="col" className="p-3 text-right">Calls</th>
                <th scope="col" className="p-3 text-right">Talk time</th><th scope="col" className="p-3 text-right">Minutes billed</th><th scope="col" className="p-3 text-right">Charged</th>
              </tr></thead>
              <tbody>
                <Line label={`Under ${s.shortSeconds} seconds`} r={s.short} />
                <Line label={`${s.shortSeconds} seconds or more`} r={s.longTotal} />
                {s.long.map(r => <Line key={r.each} sub label={`Billed as ${n(r.each)} ${r.each === 1 ? "minute" : "minutes"} each`} r={r} />)}
                <Line label="Not charged (no answer, voicemail)" r={s.free} />
                <Line strong label="Total" r={s.total} />
              </tbody>
            </table>
          </div>
          <p className="text-xs text-slate-500">
            A minute that has started is billed in full. Free test calls are not counted.
            {s.total.bundledMinutes > 0 && ` ${n(s.total.bundledMinutes)} of the minutes billed came from your pack, at no extra charge.`}
          </p>
        </div>
      )}
    </Shell>
  );
}
