import Link from "next/link";
import { TRIGGER_LABEL, WORKFLOW_TEMPLATES, type TriggerType } from "@botbricks/workflows";
import { listWorkflows } from "@/lib/workflows/service";
import { first, type SearchParams } from "@/lib/campaigns/ui";
import { createWorkflowAction, toggleWorkflowAction } from "./actions";
import { Flash, NotEntitled, PageHead, RunBadge, istTime, requireWorkflowsPage } from "./ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Workflows" };

export default async function WorkflowsPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { ctx, db, access, canEdit } = await requireWorkflowsPage();
  const rows = await listWorkflows(db, ctx.tenantId);

  return (
    <main className="page">
      <PageHead title="Workflows" sub="When something happens, do the next thing automatically: send a WhatsApp, call again, tell your team or your own system." />
      <Flash ok={first(sp.ok)} error={first(sp.error)} />
      {!access.entitled && <NotEntitled />}

      <section className="mt-6" aria-labelledby="mine">
        <h2 id="mine" className="card-title">Your workflows</h2>
        {rows.length === 0 ? (
          <div className="mt-3 rounded-2xl border border-dashed border-slate-300 bg-white/60 p-8 text-center">
            <p className="font-medium">No workflows yet</p>
            <p className="mt-1 text-sm text-slate-600">{canEdit ? "Start from a template below, or from a blank page." : "A tenant admin or agent manager can create one."}</p>
          </div>
        ) : (
          <div className="mt-3 overflow-x-auto rounded-2xl border border-slate-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-slate-600"><tr><th className="p-3">Name</th><th className="p-3">Starts</th><th className="p-3">On</th><th className="p-3">Last run</th><th className="p-3">Runs today</th><th className="p-3"><span className="sr-only">Links</span></th></tr></thead>
              <tbody>{rows.map(w => (
                <tr key={w.id} className="border-t border-slate-100">
                  <td className="p-3">
                    <Link className="font-medium text-brand" href={`/workflows/${w.id}`}>{w.name}</Link>
                    <div className="text-xs text-slate-500">{w.published ? `Version ${w.current_version}` : "Not published"}{w.has_draft ? " · unpublished changes" : ""}</div>
                  </td>
                  <td className="p-3 text-slate-700">{w.trigger_type ? TRIGGER_LABEL[w.trigger_type as TriggerType] ?? w.trigger_type : "—"}</td>
                  <td className="p-3">
                    {canEdit && w.published ? (
                      <form action={toggleWorkflowAction}>
                        <input type="hidden" name="id" value={w.id} /><input type="hidden" name="enabled" value={String(!w.enabled)} />
                        <button role="switch" aria-checked={w.enabled} aria-label={`${w.enabled ? "Switch off" : "Switch on"} ${w.name}`}
                          className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand ${w.enabled ? "bg-brand" : "bg-slate-300"}`}>
                          <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${w.enabled ? "translate-x-5" : "translate-x-0.5"}`} />
                        </button>
                      </form>
                    ) : <span className={w.enabled ? "badge-green" : "badge-slate"}>{w.enabled ? "On" : "Off"}</span>}
                  </td>
                  <td className="p-3 whitespace-nowrap">{w.last_run_at ? <><RunBadge status={w.last_run_status ?? "pending"} /> <span className="text-slate-600">{istTime(w.last_run_at)}</span></> : <span className="text-slate-500">Never</span>}</td>
                  <td className="p-3">{w.runs_today}</td>
                  <td className="p-3 whitespace-nowrap"><Link className="text-brand hover:underline" href={`/workflows/${w.id}/runs`}>Run history</Link></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>

      {canEdit && (
        <section className="mt-8" aria-labelledby="start">
          <h2 id="start" className="card-title">Start from a template</h2>
          <div className="mt-3 grid gap-4 md:grid-cols-2">
            {WORKFLOW_TEMPLATES.map(t => (
              <form key={t.key} action={createWorkflowAction} className="card card-hover flex flex-col">
                <input type="hidden" name="template" value={t.key} />
                <h3 className="font-semibold text-slate-900">{t.name}</h3>
                <p className="mt-1 flex-1 text-sm text-slate-600">{t.description}</p>
                <button className="btn-secondary mt-4 self-start">Use this template</button>
              </form>
            ))}
          </div>
          <form action={createWorkflowAction} className="card mt-4 flex flex-wrap items-end gap-3">
            <div className="min-w-[16rem] flex-1"><label htmlFor="wf-name" className="label">Or start blank</label><input id="wf-name" name="name" className="input" placeholder="For example: Thank parents who paid" maxLength={120} /></div>
            <button className="btn-primary">Create workflow</button>
          </form>
        </section>
      )}
      {!canEdit && access.entitled && <p className="mt-6 text-sm text-slate-600">You can view workflows and their runs. Changing them needs a tenant admin or agent manager with access to every branch.</p>}
    </main>
  );
}
