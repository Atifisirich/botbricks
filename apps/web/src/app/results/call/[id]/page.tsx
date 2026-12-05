import Link from "next/link";
import { notFound } from "next/navigation";
import { Flash, Inr, first, istDateTime, type SearchParams } from "@/lib/campaigns/ui";
import { requireCtx } from "@/lib/campaigns/action";
import { getCallDetail, listAssignees } from "@/lib/results/queries";
import { formatDuration } from "@/lib/results/pivot";
import { AnswerValue, OutcomePill, isAnswered, moodWord, statusWords } from "@/components/results/Answer";
import { readCallAgainAction, saveFollowUpAction } from "../../actions";

export const dynamic = "force-dynamic";

/**
 * One call as a short report, in the order a business owner needs it:
 * who and what happened (outcome + one-line summary + next step) -> what we learned (the collected answers, big) ->
 * follow-up -> the full conversation and technical details, folded away until asked for.
 */
export default async function CallReport({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { id } = await params; const sp = await searchParams;
  const { ctx, db } = await requireCtx();
  const d = await getCallDetail(db, ctx.tenantId, id, ctx.branchIds);
  if (!d) notFound();
  const assignees = await listAssignees(db, ctx.tenantId);
  const rec = d.recordingPath ? `/api/recordings/${id}` : null;
  const canWrite = ctx.role !== "viewer";
  const aiOn = !!(process.env.LLM_BASE_URL && process.env.LLM_API_KEY && process.env.LLM_MODEL);
  const connected = d.status === "completed";
  const answered = d.fields.filter(f => isAnswered(d.values[f.key])).length;
  const back = d.campaignId ? { href: `/results/campaign/${d.campaignId}`, label: d.campaignName ?? "Campaign results" } : { href: "/results", label: "Results" };
  const mood = moodWord(d.sentiment);
  const userTurns = d.turns.filter(t => t.role === "user").length;

  return (
    <main className="page max-w-5xl">
      <Link href={back.href} className="text-sm font-medium text-brand hover:underline">← {back.label}</Link>
      <div className="mt-3"><Flash error={first(sp.error)} ok={first(sp.ok)} /></div>

      {/* 1. Who, and what happened */}
      <header className="card mt-1">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="page-title break-words">{d.contactName ?? "Inbound caller"}</h1>
            <p className="mt-1 text-sm text-slate-600">
              <a href={d.contactPhone ? `tel:${d.contactPhone}` : undefined} className="font-medium text-slate-800 hover:text-brand">{d.contactPhone ?? "Unknown number"}</a>
              <span className="mx-2 text-slate-300">|</span>{istDateTime(d.startedAt ?? d.createdAt)}
              {connected && d.durationSec != null && <><span className="mx-2 text-slate-300">|</span>{formatDuration(d.durationSec)}</>}
            </p>
          </div>
          <div className="flex flex-col items-end gap-1.5">
            <OutcomePill outcome={d.outcome} status={d.status} sentiment={d.sentiment} size="lg" />
            {mood && connected && <span className="text-xs text-slate-500">Caller seemed {mood.toLowerCase()}</span>}
          </div>
        </div>
        {(d.summary || d.nextStep) && (
          <div className="mt-4 grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-[1fr_auto]">
            {d.summary && <p className="text-[1.05rem] leading-relaxed text-slate-800">{d.summary}</p>}
            {d.nextStep && (
              <div className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-inset ring-amber-200 sm:max-w-xs">
                <div className="text-xs font-semibold text-amber-700">Next step</div><div className="mt-0.5 font-medium">{d.nextStep}</div></div>)}
          </div>)}
      </header>

      <div className="mt-5 grid gap-5 xl:grid-cols-[1fr_20rem]">
        <div className="space-y-5">
          {/* 2. What we learned */}
          <section aria-labelledby="learned" className="card">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 id="learned" className="card-title">What we learned</h2>
              {d.fields.length > 0 && <span className="text-sm text-slate-500">{answered} of {d.fields.length} answered</span>}
            </div>
            {d.fields.length === 0 ? <p className="mt-2 text-sm text-slate-600">This agent is not set up to collect any details. Add questions to the agent to see answers here.</p> : (
              <dl className="mt-4 grid gap-3 sm:grid-cols-2">
                {d.fields.map(f => (
                  <div key={f.key} className={`rounded-xl border px-4 py-3 ${isAnswered(d.values[f.key]) ? "border-slate-200 bg-white" : "border-dashed border-slate-200 bg-slate-50/60"}`}>
                    <dt className="text-sm text-slate-500">{f.label}</dt>
                    <dd className="mt-1"><AnswerValue type={f.type} value={d.values[f.key]} size="lg" /></dd>
                  </div>))}
              </dl>)}
            {connected && d.fields.length > 0 && answered === 0 && userTurns > 0 && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-blue-50 px-4 py-3 text-sm text-blue-900 ring-1 ring-inset ring-blue-200">
                <span>{aiOn ? "The answers have not been read from this conversation yet." : "AI call reading is not switched on yet, so answers are not filled in automatically. The full conversation is below."}</span>
                {aiOn && canWrite && <form action={readCallAgainAction}><input type="hidden" name="id" value={d.id} /><button className="btn-primary">Read this call</button></form>}
              </div>)}
            {connected && answered > 0 && aiOn && canWrite && (
              <form action={readCallAgainAction} className="mt-3 text-right"><input type="hidden" name="id" value={d.id} />
                <button className="text-sm font-medium text-slate-500 hover:text-brand">Something looks wrong? Read the call again</button></form>)}
          </section>

          {/* 4. The conversation, folded away */}
          <details className="card group">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3">
              <span className="card-title">Full conversation</span>
              <span className="flex items-center gap-2 text-sm text-slate-500">{d.turns.length ? `${d.turns.length} messages` : "Not available"}
                <svg aria-hidden viewBox="0 0 16 16" className="h-4 w-4 transition-transform group-open:rotate-180" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 6l4 4 4-4" /></svg></span>
            </summary>
            <div className="mt-4 space-y-4">
              {rec && <audio controls preload="none" src={rec} className="w-full"><a href={rec}>Download the recording</a></audio>}
              {d.turns.length === 0 ? <p className="text-sm text-slate-600">{connected ? "No transcript was saved for this call." : `The call was not answered (${statusWords(d.status).toLowerCase()}), so there is no conversation.`}</p> : (
                <ol className="space-y-2">{d.turns.map((t, i) => (
                  <li key={i} className={`flex ${t.role === "agent" ? "" : "justify-end"}`}>
                    <div className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm ${t.role === "agent" ? "rounded-tl-sm bg-slate-100 text-slate-800" : t.role === "user" ? "rounded-tr-sm bg-brand-50 text-slate-900" : "bg-amber-50 text-xs"}`}>
                      <div className="mb-0.5 text-xs font-semibold text-slate-500">{t.role === "agent" ? "Agent" : t.role === "user" ? (d.contactName ?? "Caller") : "System"}</div>{t.text}</div></li>))}</ol>)}
            </div>
          </details>
        </div>

        <aside className="space-y-5">
          {/* 3. Follow-up */}
          <section aria-labelledby="fu" className="card">
            <h2 id="fu" className="card-title">Follow-up</h2>
            {!d.followUp ? <p className="mt-2 text-sm text-slate-600">You can track follow-up once the call has finished.</p> : (
              <form action={saveFollowUpAction} className="mt-3 space-y-3"><input type="hidden" name="id" value={d.id} />
                <label className="flex items-center gap-2.5 rounded-lg border border-slate-200 px-3 py-2.5 text-sm font-medium">
                  <input type="checkbox" name="actioned" defaultChecked={d.followUp.actioned} disabled={!canWrite} className="h-4 w-4" /> Followed up, nothing left to do</label>
                <div><label className="label" htmlFor="as">Who should follow up</label>
                  <select id="as" name="assignedTo" className="input" defaultValue={d.followUp.assignedTo ?? ""} disabled={!canWrite}><option value="">Nobody yet</option>{assignees.map(a => <option key={a.userId} value={a.userId}>{a.name}</option>)}</select></div>
                <div><label className="label" htmlFor="nt">Notes</label><textarea id="nt" name="notes" rows={3} maxLength={2000} className="input" placeholder="e.g. Called back, visit fixed for Saturday" defaultValue={d.followUp.notes ?? ""} disabled={!canWrite} /></div>
                {canWrite ? <button className="btn-primary w-full">Save follow-up</button> : <p className="text-xs text-slate-500">Your role is read-only.</p>}
              </form>)}
          </section>

          <details className="card group">
            <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-semibold text-slate-700">Call details
              <svg aria-hidden viewBox="0 0 16 16" className="h-4 w-4 transition-transform group-open:rotate-180" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 6l4 4 4-4" /></svg></summary>
            <dl className="mt-3 space-y-1.5 text-sm">
              <Row k="Agent" v={`${d.agentName} (version ${d.agentVersion})`} />
              {d.campaignName && <Row k="Campaign" v={d.campaignName} />}
              <Row k="Direction" v={d.direction === "inbound" ? "They called us" : "We called them"} />
              <Row k="Call status" v={statusWords(d.status)} />
              <Row k="Cost" v={d.cost ? <><Inr paise={d.cost.amountPaise} /><span className="block text-xs text-slate-500">{d.cost.billedMinutes} billed min{d.cost.bundledUsed > 0 ? `, ${d.cost.bundledUsed} from your bundle` : ""}</span></> : "Not billed"} />
              <Row k="Dialled" v={istDateTime(d.createdAt)} /><Row k="Ended" v={istDateTime(d.endedAt)} />
            </dl>
          </details>
        </aside>
      </div>
    </main>
  );
}
const Row = ({ k, v }: { k: string; v: React.ReactNode }) => <div className="flex justify-between gap-3"><dt className="text-slate-500">{k}</dt><dd className="text-right text-slate-800">{v}</dd></div>;
