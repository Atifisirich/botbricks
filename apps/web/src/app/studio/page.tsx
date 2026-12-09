import Link from "next/link";
import type { ReactNode } from "react";
import { pool } from "@/lib/db";
import { requireTeamSession } from "@/lib/session";
import { today } from "@/lib/owner";
import { REQUEST_KINDS } from "@/lib/studio";
import { dateTimeIst, formatInr } from "@/lib/billing/format";
import { Banner } from "../agents/ui";
import { newAgentAction, requestStatusAction } from "./actions";
import { Open } from "./parts";

export const dynamic = "force-dynamic";
export const metadata = { title: "Today" };

function Block({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  if (!count) return null;
  return (
    <section aria-label={title}>
      <h2 className="card-title">{title} <span className="font-normal text-slate-500">({count})</span></h2>
      <ul className="mt-2 divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">{children}</ul>
    </section>
  );
}
function Row({ title, sub, children }: { title: string; sub?: ReactNode; children: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 p-4">
      <div className="min-w-0 flex-1 basis-60"><p className="font-semibold text-slate-900">{title}</p>{sub}</div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </li>
  );
}

export default async function Today({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams, s = await requireTeamSession();
  const t = await today(pool, s.isPlatformAdmin);
  const waiting = t.requests.length + t.okay.length + t.changes.length + t.nearLimit.length + t.lowWallet.length;
  return (
    <main className="page max-w-4xl space-y-7">
      <header>
        <h1 className="page-title">Today</h1>
        <p className="page-sub">{waiting ? "These are waiting for you." : "Nothing is waiting for you."}</p>
        <Banner msg={sp.ok} error={sp.error} />
      </header>

      <Block title="They said okay" count={t.okay.length}>
        {t.okay.map(a => <Row key={a.id} title={`${a.tenantName}: ${a.name}`} sub={<p className="text-sm text-slate-600">Ready to go live.</p>}>
          <Open primary tenantId={a.tenantId} to={`/agents/${a.id}?tab=test`} label={s.isPlatformAdmin ? "Check and go live" : "Open"} /></Row>)}
      </Block>

      <Block title="New requests" count={t.requests.length}>
        {t.requests.map(r => <Row key={r.id} title={`${r.tenantName}: ${REQUEST_KINDS[r.kind].toLowerCase()}`}
          sub={<><p className="mt-1 line-clamp-3 whitespace-pre-wrap text-sm text-slate-700">{r.goal}</p>
            <p className="mt-1 text-xs text-slate-500">{dateTimeIst(r.createdAt)}{r.phone ? `, call back on ${r.phone}` : ""}{r.script ? ", script attached" : ""}</p></>}>
          {r.kind === "calls" ? <form action={newAgentAction}><input type="hidden" name="requestId" value={r.id} /><button className="btn-primary">Build it</button></form>
            : <Open primary tenantId={r.tenantId} to={r.kind === "workflow" ? "/workflows" : r.kind === "dashboard" ? "/dashboards" : "/agents"} label="Open business" />}
          <form action={requestStatusAction}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="status" value="done" /><button className="btn-secondary">Mark done</button></form>
        </Row>)}
      </Block>

      <Block title="They asked for changes" count={t.changes.length}>
        {t.changes.map(a => <Row key={a.id} title={`${a.tenantName}: ${a.name}`} sub={a.note && <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{a.note}</p>}>
          <Open primary tenantId={a.tenantId} to={`/agents/${a.id}`} label="Make the changes" /></Row>)}
      </Block>

      <Block title="Free test calls nearly used" count={t.nearLimit.length}>
        {t.nearLimit.map(a => <Row key={a.id} title={`${a.tenantName}: ${a.name}`} sub={<p className="text-sm text-slate-600">{a.testsByClient} of {a.testLimit} used.</p>}>
          <Open tenantId={a.tenantId} to={`/agents/${a.id}?tab=test`} label="Open" /></Row>)}
      </Block>

      <Block title="Live businesses with a low wallet" count={t.lowWallet.length}>
        {t.lowWallet.map(b => <Row key={b.id} title={b.name} sub={<p className="text-sm text-slate-600">{formatInr(b.walletPaise)} left.</p>}>
          <Link className="btn-secondary" href={`/admin/tenants/${b.id}?tab=wallet`}>Open wallet</Link></Row>)}
      </Block>

      <Block title="With clients for testing" count={t.testing.length}>
        {t.testing.map(a => <Row key={a.id} title={`${a.tenantName}: ${a.name}`} sub={<p className="text-sm text-slate-600">{a.testsByClient} of {a.testLimit} free test calls used.</p>}>
          <Open tenantId={a.tenantId} to={`/agents/${a.id}?tab=test`} label="Open" /></Row>)}
      </Block>

      <p className="flex flex-wrap gap-x-6 gap-y-2 border-t border-slate-200 pt-4 text-sm text-slate-600">
        <Link className="hover:text-brand" href="/studio/businesses"><b className="tabular-nums text-slate-900">{t.counts.businesses}</b> businesses</Link>
        <Link className="hover:text-brand" href="/studio/agents"><b className="tabular-nums text-slate-900">{t.counts.live}</b> live agents</Link>
        <Link className="hover:text-brand" href="/studio/agents"><b className="tabular-nums text-slate-900">{t.counts.building}</b> being built</Link>
      </p>
    </main>
  );
}
