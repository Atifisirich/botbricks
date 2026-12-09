import { pool } from "@/lib/db";
import { requireTeamSession } from "@/lib/session";
import { Banner } from "../agents/ui";
import { REQUEST_KINDS, REQUEST_STATUS, listTeam, studioOverview, type ReviewStatus } from "@/lib/studio";
import { dateTimeIst } from "@/lib/billing/format";
import { addTeammateAction, removeTeammateAction, requestStatusAction, workForAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Studio" };

const STAGE: Record<ReviewStatus, [string, string]> = {
  changes: ["Changes asked", "badge-red"], approved: ["Approved: switch it on", "badge-green"], waiting: ["Waiting for the business", "badge-amber"],
  live: ["Live", "badge-green"], replaced: ["Replaced", "badge-slate"],
};
const ORDER: ReviewStatus[] = ["changes", "approved", "waiting"];

function Open({ tenantId, to, label, primary }: { tenantId: string; to: string; label: string; primary?: boolean }) {
  return <form action={workForAction}><input type="hidden" name="tenantId" value={tenantId} /><input type="hidden" name="to" value={to} /><button className={primary ? "btn-primary" : "btn-secondary"}>{label}</button></form>;
}

export default async function Studio({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams, s = await requireTeamSession();
  const [{ requests, reviews, businesses }, team] = await Promise.all([studioOverview(pool), s.isPlatformAdmin ? listTeam(pool) : Promise.resolve([])]);
  reviews.sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status));

  return (
    <main className="page space-y-8">
      <header>
        <h1 className="page-title">Studio</h1>
        <p className="page-sub max-w-2xl">Build for a business, make a test call, send it for approval, then switch it on.</p>
        <Banner msg={sp.ok} error={sp.error} />
      </header>

      <section aria-labelledby="asked">
        <h2 id="asked" className="card-title">Requests to build</h2>
        {requests.length === 0 ? <p className="mt-2 text-sm text-slate-600">No open requests.</p> : (
          <ul className="mt-3 divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">
            {requests.map(r => (
              <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 p-4">
                <div className="min-w-0 flex-1 basis-64">
                  <p className="font-semibold text-slate-900">{r.tenantName}: {REQUEST_KINDS[r.kind].toLowerCase()}</p>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{r.goal}</p>
                  <p className="mt-1 text-xs text-slate-500">{dateTimeIst(r.createdAt)}{r.phone ? ` · call ${r.phone}` : ""} · {REQUEST_STATUS[r.status]}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <form action={requestStatusAction}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="status" value={r.status === "new" ? "building" : "done"} />
                    <button className="btn-secondary">{r.status === "new" ? "Start building" : "Mark done"}</button></form>
                  <Open tenantId={r.tenantId} to="/agents" label="Open business" primary />
                </div>
              </li>
            ))}
          </ul>)}
      </section>

      <section aria-labelledby="approvals">
        <h2 id="approvals" className="card-title">Approvals</h2>
        {reviews.length === 0 ? <p className="mt-2 text-sm text-slate-600">Nothing is waiting.</p> : (
          <ul className="mt-3 divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">
            {reviews.map(r => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="min-w-0 flex-1 basis-64">
                  <p className="font-semibold text-slate-900">{r.tenantName}: {r.name}</p>
                  <p className="mt-1 text-sm"><span className={STAGE[r.status][1]}>{STAGE[r.status][0]}</span> <span className="text-slate-500">{r.kind === "agent" ? "Agent" : "Workflow"} · sent {dateTimeIst(r.sentAt)}</span></p>
                  {r.status === "changes" && r.note && <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{r.note}</p>}
                </div>
                <Open tenantId={r.tenantId} to={`/${r.kind === "agent" ? "agents" : "workflows"}/${r.targetId}`} label="Open" />
              </li>
            ))}
          </ul>)}
      </section>

      <section aria-labelledby="biz">
        <h2 id="biz" className="card-title">Businesses</h2>
        <div className="mt-3 overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-600"><tr><th className="p-3">Business</th><th className="p-3 text-right">Live agents</th><th className="hidden p-3 text-right sm:table-cell">Being built</th><th className="hidden p-3 text-right sm:table-cell">Open requests</th><th className="p-3"><span className="sr-only">Open</span></th></tr></thead>
            <tbody>{businesses.map(b => (
              <tr key={b.id} className="border-t border-slate-100">
                <td className="p-3 font-medium text-slate-900">{b.name}{b.status !== "active" && <span className="badge-slate ml-2">{b.status}</span>}</td>
                <td className="p-3 text-right tabular-nums">{b.live}</td><td className="hidden p-3 text-right tabular-nums sm:table-cell">{b.building}</td><td className="hidden p-3 text-right tabular-nums sm:table-cell">{b.requests}</td>
                <td className="p-3"><div className="flex justify-end"><Open tenantId={b.id} to="/agents" label="Open" /></div></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </section>

      {s.isPlatformAdmin && (
        <section aria-labelledby="team" className="card">
          <h2 id="team" className="card-title">Your team</h2>
          <p className="mt-1 text-sm text-slate-600">Teammates can build, test, send for approval and switch on. They cannot see revenue, costs, prices, wallets or keys.</p>
          {team.length > 0 && <ul className="mt-3 divide-y divide-slate-100 text-sm">{team.map(m => (
            <li key={m.email} className="flex items-center justify-between gap-3 py-2"><span>{m.email}</span>
              <form action={removeTeammateAction}><input type="hidden" name="email" value={m.email} /><button className="text-red-700 hover:underline">Remove</button></form></li>))}</ul>}
          <form action={addTeammateAction} className="mt-3 flex flex-wrap items-end gap-2">
            <label className="min-w-[16rem] flex-1"><span className="label">Teammate&apos;s email</span><input name="email" type="email" required className="input" placeholder="name@example.com" /></label>
            <button className="btn-primary">Add teammate</button>
          </form>
        </section>
      )}
    </main>
  );
}
