import { notFound } from "next/navigation";
import { Shell, StatusBadge, Inr, btn, card, first, input, istDateTime, label, type SearchParams } from "@/lib/campaigns/ui";
import { requireCtx } from "@/lib/campaigns/action";
import { getCallDetail, listAssignees } from "@/lib/results/queries";
import { formatDuration, formatFieldValue, sentimentLabel } from "@/lib/results/pivot";
import { saveFollowUpAction } from "../../actions";

export const dynamic = "force-dynamic";

export default async function CallDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { id } = await params; const sp = await searchParams;
  const { ctx, db } = await requireCtx();
  const d = await getCallDetail(db, ctx.tenantId, id, ctx.branchIds);
  if (!d) notFound();
  const assignees = await listAssignees(db, ctx.tenantId);
  const rec = d.recordingPath ? `/api/recordings/${id}` : null; // signed/redirected server-side (works for storage objects and http(s) URLs)
  const canWrite = ctx.role !== "viewer";
  const back = d.campaignId ? { href: `/results/campaign/${d.campaignId}`, label: "Campaign results" } : { href: "/results", label: "Results" };
  return (
    <Shell title={d.contactName ?? "Inbound caller"} back={back} flash={{ error: first(sp.error), ok: first(sp.ok) }}
      subtitle={<>{d.contactPhone ?? "Unknown number"} · {d.agentName} (v{d.agentVersion}){d.campaignName ? ` · ${d.campaignName}` : ""} · {d.direction}</>}>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <section className={card} aria-labelledby="sum"><h2 id="sum" className="mb-1 font-medium">Summary</h2>
            <p className="text-sm">{d.summary ?? "No summary was produced for this call."}</p></section>

          <section className={card} aria-labelledby="rec"><h2 id="rec" className="mb-2 font-medium">Recording</h2>
            {rec ? <audio controls preload="none" src={rec} className="w-full"><a href={rec}>Download the recording</a></audio>
              : <p className="text-sm text-slate-600">{d.recordingPath ? "A recording was saved but cannot be played here yet." : "No recording for this call."}</p>}</section>

          <section className={card} aria-labelledby="tr"><h2 id="tr" className="mb-2 font-medium">Transcript</h2>
            {d.turns.length === 0 ? <p className="text-sm text-slate-600">No transcript available.</p> : (
              <ol className="space-y-2">{d.turns.map((t, i) => (
                <li key={i} className={`flex ${t.role === "agent" ? "" : "justify-end"}`}>
                  <div className={`max-w-[85%] rounded-lg px-3 py-2 text-sm ${t.role === "agent" ? "bg-slate-100" : t.role === "user" ? "bg-blue-50" : "bg-amber-50 text-xs"}`}>
                    <div className="mb-0.5 text-xs font-medium text-slate-500">{t.role === "agent" ? "Agent" : t.role === "user" ? "Caller" : "System"}</div>{t.text}</div></li>))}</ol>)}</section>
        </div>

        <aside className="space-y-4">
          <section className={card} aria-labelledby="out"><h2 id="out" className="mb-2 font-medium">Outcome</h2>
            <dl className="space-y-1 text-sm">
              <Row k="Outcome" v={d.outcome ?? "—"} /><Row k="Call status" v={<StatusBadge status={d.status} />} />
              <Row k="Sentiment" v={`${sentimentLabel(d.sentiment)}${d.sentiment != null ? ` (${d.sentiment})` : ""}`} /><Row k="Duration" v={formatDuration(d.durationSec)} />
              <Row k="Cost" v={d.cost ? <><Inr paise={d.cost.amountPaise} />{d.cost.bundledUsed > 0 ? <span className="block text-xs text-slate-500">{d.cost.bundledUsed} min from your bundle</span> : null}<span className="block text-xs text-slate-500">{d.cost.billedMinutes} billed min</span></> : "Not billed yet"} />
            </dl></section>

          <section className={card} aria-labelledby="fld"><h2 id="fld" className="mb-2 font-medium">Collected information</h2>
            {d.fields.length === 0 ? <p className="text-sm text-slate-600">This agent does not collect any fields.</p> : (
              <dl className="space-y-1 text-sm">{d.fields.map(f => <Row key={f.key} k={f.label} v={formatFieldValue(f.type, d.values[f.key]) || <span className="text-slate-300">—</span>} />)}</dl>)}</section>

          <section className={card} aria-labelledby="ts"><h2 id="ts" className="mb-2 font-medium">Timestamps</h2>
            <dl className="space-y-1 text-sm"><Row k="Queued" v={istDateTime(d.createdAt)} /><Row k="Started" v={istDateTime(d.startedAt)} /><Row k="Ended" v={istDateTime(d.endedAt)} /><Row k="Processed" v={istDateTime(d.processedAt)} /></dl></section>

          <section className={card} aria-labelledby="fu"><h2 id="fu" className="mb-2 font-medium">Follow-up</h2>
            {!d.followUp ? <p className="text-sm text-slate-600">Follow-ups are available once the call&apos;s results are in.</p> : (
              <form action={saveFollowUpAction} className="space-y-3"><input type="hidden" name="id" value={d.id} />
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="actioned" defaultChecked={d.followUp.actioned} disabled={!canWrite} /> Actioned</label>
                <div><label className={label} htmlFor="as">Assign to</label>
                  <select id="as" name="assignedTo" className={input} defaultValue={d.followUp.assignedTo ?? ""} disabled={!canWrite}><option value="">Nobody</option>{assignees.map(a => <option key={a.userId} value={a.userId}>{a.name}</option>)}</select></div>
                <div><label className={label} htmlFor="nt">Notes</label><textarea id="nt" name="notes" rows={3} maxLength={2000} className={input} defaultValue={d.followUp.notes ?? ""} disabled={!canWrite} /></div>
                {canWrite ? <button className={btn}>Save follow-up</button> : <p className="text-xs text-slate-500">Your role is read-only.</p>}
              </form>)}</section>
        </aside>
      </div>
    </Shell>
  );
}
const Row = ({ k, v }: { k: string; v: React.ReactNode }) => <div className="flex justify-between gap-3"><dt className="text-slate-500">{k}</dt><dd className="text-right">{v}</dd></div>;
