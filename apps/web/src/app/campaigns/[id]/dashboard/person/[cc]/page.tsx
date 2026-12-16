import { Fragment } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Shell, btnGhost } from "@/lib/campaigns/ui";
import { requireCtx } from "@/lib/campaigns/action";
import { getCampaign } from "@/lib/campaigns/service";
import { loadPeople } from "@/lib/dashboards/buckets";
import { getCallDetail } from "@/lib/results/queries";
import { dateTimeIst } from "@/lib/billing/format";
import { correctResultAction, followUpAction } from "../../actions";
import { ChildrenLines, Ticks } from "../../People";
import { listNote } from "../../Summary";

export const dynamic = "force-dynamic";
export const metadata = { title: "Person" };

const STATUS: Record<string, string> = { completed: "Picked up", no_answer: "No answer", busy: "Busy", voicemail: "Voicemail", failed: "Call failed", queued: "Starting", in_progress: "On the call" };
const label = (k: string) => k.replace(/[_-]+/g, " ").replace(/^./, c => c.toUpperCase());

/** Everything known about one person in a campaign: why they are in their list, their answers and every call. */
export default async function PersonPage({ params, searchParams }: { params: Promise<{ id: string; cc: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const [{ id, cc }, sp] = await Promise.all([params, searchParams]);
  const { ctx, db } = await requireCtx();
  const c = await getCampaign(db, ctx.tenantId, id, ctx.branchIds);
  if (!c) notFound();
  const { people, buckets, board, rules, outcomes } = await loadPeople(db, ctx.tenantId, c, ctx.branchIds);
  const p = people.find(x => x.ccId === cc);
  if (!p) notFound();
  const bucket = buckets.find(b => b.key === p.bucket);
  const ids = (await db.query("select id from conversations where campaign_contact_id=$1 and tenant_id=$2 order by created_at desc, id desc limit 10", [cc, ctx.tenantId])).rows.map(r => r.id as string);
  const calls = (await Promise.all(ids.map(x => getCallDetail(db, ctx.tenantId, x, ctx.branchIds)))).filter(x => x !== null);
  const canWrite = ctx.role !== "viewer" && !ctx.readOnly;
  const base = `/campaigns/${id}/dashboard`, self = `${base}/person/${cc}`;
  const info: [string, string][] = [["Phone", p.phone], ...Object.entries(p.details).map(([k, v]): [string, string] => [label(k), v]),
    ...p.answers.map((a): [string, string] => [a.label, a.value]), ...(p.callbackTime ? [["Asked to be called", p.callbackTime] as [string, string]] : [])];
  const note = bucket ? listNote(board, rules, bucket) : null;
  return (
    <Shell bare title={p.name} back={{ href: base, label: "Back to the dashboard" }} flash={{ error: sp.error, ok: sp.ok }}
      subtitle={<>{bucket && <span className="badge-brand">{bucket.label}</span>}{p.onDncList && <span className="badge-red ml-2">On do-not-call list</span>}</>}>
      <section className="card mb-4" aria-label="Why this list">
        <h2 className="card-title">Why they are in this list</h2>
        {note && <p className="mt-1 text-sm text-slate-700">{note.when}</p>}
        {p.said && <p className="mt-2 rounded-lg bg-slate-50 p-3 text-sm">Their words: &ldquo;{p.said}&rdquo;</p>}
        <ChildrenLines person={p} />
        {note && <p className="mt-2 text-sm"><b>What to do:</b> {note.todo}</p>}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {bucket?.group !== "no" && !p.onDncList && <a className="btn-primary" href={`tel:${p.phone}`}>Call {p.phone}</a>}
          {canWrite && p.bucket !== "dnc" && <Ticks board={board} person={p} back={self} />}
          {canWrite && p.callId && p.tickable && bucket?.group === "act" && (
            <form action={followUpAction}><input type="hidden" name="id" value={p.callId} /><input type="hidden" name="back" value={self} /><input type="hidden" name="actioned" value={String(!p.actioned)} />
              <button aria-pressed={p.actioned} className={btnGhost}>{p.actioned ? "Done ✓" : "Mark done"}</button></form>)}
        </div>
        {canWrite && p.callId && outcomes.length > 0 && (
          <details className="mt-3"><summary className="cursor-pointer text-sm text-brand">Wrong result?</summary>
            <form action={correctResultAction} className="mt-2 flex flex-wrap gap-2">
              <input type="hidden" name="id" value={p.callId} /><input type="hidden" name="back" value={self} />
              <select name="outcome" required defaultValue="" className="input max-w-xs" aria-label="Correct result"><option value="" disabled>Choose the right one</option>
                {outcomes.map(o => <option key={o} value={o}>{board.labels[o] ?? o}</option>)}</select>
              <button className={btnGhost}>Save</button>
            </form></details>)}
      </section>

      <section className="card mb-4" aria-label="Details">
        <h2 className="card-title">Details</h2>
        <dl className="mt-2 grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
          {info.map(([k, v]) => <Fragment key={k}><dt className="break-words text-slate-500">{k}</dt><dd className="break-words">{v}</dd></Fragment>)}
        </dl>
      </section>

      <section aria-label="Calls">
        <h2 className="mb-2 text-lg font-semibold">Calls <span className="font-normal text-slate-500">({calls.length})</span></h2>
        {calls.length === 0 && <p className="text-sm text-slate-600">Not called yet.</p>}
        {calls.map((v, i) => (
          <article key={v.id} className="card mb-3">
            <p className="flex flex-wrap items-center justify-between gap-2 text-sm"><span className="font-semibold">{dateTimeIst(v.startedAt ?? v.createdAt)}</span>
              <span className="text-slate-600">{STATUS[v.status] ?? v.status}{v.durationSec ? `, ${v.durationSec} seconds` : ""}{v.outcome ? `, ${board.labels[v.outcome] ?? v.outcome}` : ""}</span></p>
            {v.summary && <p className="mt-2 text-sm">{v.summary}</p>}
            {v.recordingPath && <audio controls preload="none" src={`/api/recordings/${v.id}`} className="mt-2 w-full"><a href={`/api/recordings/${v.id}`}>Play recording</a></audio>}
            {v.turns.length > 0 && (
              <details className="mt-2" open={i === 0}><summary className="cursor-pointer text-sm text-brand">What was said</summary>
                <ul className="mt-2 space-y-1 text-sm">{v.turns.map((t, k) => <li key={k} className="break-words"><b>{t.role === "user" ? "Them" : "Agent"}:</b> {t.text}</li>)}</ul></details>)}
            <Link className="mt-2 inline-block text-sm text-brand" href={`/results/call/${v.id}`}>Open the full call page</Link>
          </article>))}
      </section>
    </Shell>
  );
}
