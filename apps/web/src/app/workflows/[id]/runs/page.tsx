import Link from "next/link";
import { notFound } from "next/navigation";
import { TRIGGER_LABEL, validateDefinition, type TriggerType } from "@botbricks/workflows";
import { getWorkflow, listRuns } from "@/lib/workflows/service";
import { first, pageParam, type SearchParams } from "@/lib/campaigns/ui";
import { runNowAction } from "../../actions";
import { Flash, PageHead, RunBadge, istTime, requireWorkflowsPage } from "../../ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Workflow runs" };
const PAGE = 25;

export default async function RunsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const { ctx, db, canEdit } = await requireWorkflowsPage();
  const w = await getWorkflow(db, ctx.tenantId, id);
  if (!w) notFound();
  const page = pageParam(sp.page);
  const { total, runs } = await listRuns(db, ctx.tenantId, w.id, PAGE, (page - 1) * PAGE);
  const live = w.definition ? validateDefinition(w.definition) : null;
  const manual = live?.ok && live.definition.trigger.type === "manual";
  const contacts = manual && canEdit ? (await db.query("select id, name, phone from contacts where tenant_id=$1 order by created_at desc limit 200", [ctx.tenantId])).rows : [];
  const pages = Math.max(1, Math.ceil(total / PAGE));

  return (
    <main className="page max-w-5xl">
      <PageHead title={`Runs: ${w.name}`} back={{ href: `/workflows/${w.id}`, label: w.name }} sub={`${total} run${total === 1 ? "" : "s"}. Each step shows what happened and when (IST).`} />
      <Flash ok={first(sp.ok)} error={first(sp.error)} />

      {manual && canEdit && w.enabled && (
        <form action={runNowAction} className="card mt-6 flex flex-wrap items-end gap-3">
          <input type="hidden" name="id" value={w.id} />
          <div className="min-w-[16rem] flex-1"><label htmlFor="contact" className="label">Run now for</label>
            <select id="contact" name="contactId" className="input"><option value="">No contact</option>{contacts.map(c => <option key={c.id} value={c.id}>{c.name} · {c.phone}</option>)}</select></div>
          <button className="btn-primary">Run now</button>
        </form>
      )}

      {runs.length === 0 ? (
        <div className="mt-6 rounded-2xl border border-dashed border-slate-300 bg-white/60 p-8 text-center"><p className="font-medium">No runs yet</p>
          <p className="mt-1 text-sm text-slate-600">{w.enabled ? "Runs appear here as soon as the trigger happens." : "Switch the workflow on to start runs."}</p></div>
      ) : (
        <ul className="mt-6 space-y-3">{runs.map(r => (
          <li key={r.id} className="card !p-0">
            <details>
              <summary className="flex cursor-pointer list-none flex-wrap items-center gap-3 p-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand">
                <RunBadge status={r.status} />
                <span className="font-medium text-slate-900">{r.contact_name ? `${r.contact_name} · ${r.contact_phone}` : r.trigger_type ? TRIGGER_LABEL[r.trigger_type as TriggerType] ?? r.trigger_type : "Run"}</span>
                <span className="text-sm text-slate-600">started {istTime(r.created_at)}</span>
                {r.status === "waiting" && r.next_run_at && <span className="text-sm text-amber-800">continues {istTime(r.next_run_at)}</span>}
                {r.finished_at && <span className="text-sm text-slate-500">finished {istTime(r.finished_at)}</span>}
                <span className="ml-auto text-xs text-slate-500">version {r.version}</span>
              </summary>
              <div className="border-t border-slate-100 p-4">
                {r.last_error && r.status !== "completed" && <p className="mb-3 text-sm text-red-800">{r.last_error}</p>}
                {r.conversation_id && <p className="mb-3 text-sm"><Link className="text-brand hover:underline" href={`/results/call/${r.conversation_id}`}>Open the conversation that started it</Link></p>}
                <ol className="space-y-1.5 text-sm">{r.steps.map((s, i) => (
                  <li key={i} className="flex flex-wrap items-baseline gap-2">
                    <RunBadge status={s.status} /><span className="font-mono text-xs text-slate-500">{s.step_id}</span>
                    <span className="text-slate-800">{s.message}</span><span className="text-xs text-slate-500">{istTime(s.created_at)}{s.attempt > 1 ? ` · try ${s.attempt}` : ""}</span>
                  </li>))}</ol>
              </div>
            </details>
          </li>
        ))}</ul>
      )}
      {pages > 1 && (
        <div className="mt-4 flex items-center justify-between text-sm text-slate-600">
          <span>Page {page} of {pages}</span>
          <span className="flex gap-2">{page > 1 && <Link className="btn-secondary" href={`?page=${page - 1}`}>Previous</Link>}{page < pages && <Link className="btn-secondary" href={`?page=${page + 1}`}>Next</Link>}</span>
        </div>
      )}
    </main>
  );
}
