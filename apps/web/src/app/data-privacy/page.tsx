import Link from "next/link";
import { pool } from "@/lib/db";
import { getSession } from "@/lib/session";
import { deletionState } from "@/lib/compliance/deletion";
import { DEFAULT_RETENTION_DAYS, RETENTION_OPTIONS } from "@/lib/compliance/retention";
import { dateTimeIst } from "@/lib/billing/format";
import { Banner } from "../agents/ui";
import { cancelDeletionAction, requestDeletionAction, setRetentionAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Data and privacy" };

export default async function DataPrivacy({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams, s = await getSession(), admin = s.role === "tenant_admin";
  const t = (await pool.query("select name, retention_days, exports_enabled from tenants where id=$1", [s.tenantId])).rows[0];
  const del = await deletionState(pool, s.tenantId);
  const current = t?.retention_days as number | null;

  return (
    <main className="page max-w-4xl space-y-6">
      <header><h1 className="page-title">Data and privacy</h1><p className="page-sub">Control how long call data is kept, take a copy of your data, or ask us to delete it.</p></header>
      <Banner msg={sp.ok} error={sp.error} />
      {!admin && <p role="note" className="rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Only a tenant admin can change these settings. You can read them here.</p>}

      <section className="card" aria-labelledby="calls">
        <h2 id="calls" className="card-title">Call recording and AI disclosure</h2>
        <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm text-slate-700">
          <li>Every recorded call says near the start that it may be recorded. The agent never claims to be human and always says it is an AI assistant when asked. Whether the opening line also says so is your choice.</li>
          <li>You are responsible for having a lawful reason to call each person. Numbers on the do-not-call list are never called, and calls only happen between 9 am and 9 pm India time.</li>
          <li>If a person asks not to be called, the agent confirms and the number is added to your do-not-call list.</li>
          <li>Recordings and transcripts are available to your team in Results and are deleted after the retention period below.</li>
        </ul>
        <p className="mt-2 text-sm"><Link href="/legal/consent" className="text-brand hover:underline">Read the consent guidance</Link> · <Link href="/legal/privacy" className="text-brand hover:underline">Privacy policy</Link> · <Link href="/legal/terms" className="text-brand hover:underline">Terms</Link></p>
      </section>

      <section className="card" aria-labelledby="ret">
        <h2 id="ret" className="card-title">Retention</h2>
        <p className="mt-1 text-sm text-slate-600">How long call recordings and transcripts are kept. Answers collected from calls, usage and invoices are kept as business records.</p>
        <form action={setRetentionAction} className="mt-3 flex flex-wrap items-end gap-3">
          <div><label htmlFor="days" className="label">Keep recordings and transcripts for</label>
            <select id="days" name="days" defaultValue={current == null ? "" : String(current)} disabled={!admin} className="input w-64">
              <option value="">Platform default ({DEFAULT_RETENTION_DAYS} days)</option>
              {RETENTION_OPTIONS.map(d => <option key={d} value={d}>{d} days</option>)}
            </select></div>
          {admin && <button className="btn-primary">Save</button>}
        </form>
      </section>

      <section className="card" aria-labelledby="exp">
        <h2 id="exp" className="card-title">Export your data</h2>
        <p className="mt-1 text-sm text-slate-600">A copy of everything stored for your account: agents, contacts, campaigns, calls, transcripts, results, dashboards and billing records. Secrets are left out.</p>
        {!admin ? <p className="mt-2 text-sm text-slate-600">Ask a tenant admin for an export.</p> : t?.exports_enabled === false ? <p className="mt-2 text-sm text-amber-800">Exports are switched off for your account. Contact support.</p> : (
          <div className="mt-3 flex flex-wrap gap-3">
            <a href="/data-privacy/export?format=zip" className="btn-primary">Download ZIP</a>
            <a href="/data-privacy/export?format=json" className="btn-secondary">Download JSON</a>
          </div>)}
      </section>

      <section className="card border-red-200" aria-labelledby="del">
        <h2 id="del" className="card-title">Delete my business data</h2>
        <p className="mt-1 text-sm text-slate-600">This sends a request. Nothing is deleted straight away: a platform administrator reviews it and removes your contacts, calls, transcripts, recordings and agents. Invoices and payment records are kept as the law requires.</p>
        {del.state === "pending" ? (
          <div className="mt-3" data-testid="deletion-pending">
            <p className="rounded bg-amber-50 p-2 text-sm text-amber-900">Request pending since {dateTimeIst(del.requestedAt)}.{del.reason ? ` Reason: ${del.reason}` : ""}</p>
            {admin && <form action={cancelDeletionAction} className="mt-3"><button className="btn-secondary">Cancel the request</button></form>}
          </div>
        ) : admin ? (
          <form action={requestDeletionAction} className="mt-3 max-w-lg space-y-3">
            {del.state === "purged" && <p className="text-sm text-slate-600">Your data was removed on {dateTimeIst(del.at)}.</p>}
            <div><label htmlFor="reason" className="label">Reason (optional)</label><textarea id="reason" name="reason" rows={2} maxLength={500} className="input" /></div>
            <div><label htmlFor="confirmName" className="label">Type your business name to confirm</label><input id="confirmName" name="confirmName" required autoComplete="off" className="input" placeholder={t?.name} /></div>
            <button className="btn-danger">Request deletion</button>
          </form>
        ) : <p className="mt-2 text-sm text-slate-600">Only a tenant admin can request deletion.</p>}
      </section>
    </main>
  );
}
