import Link from "next/link";
import { notFound } from "next/navigation";
import { describeDefinition, validateDefinition } from "@botbricks/workflows";
import { builderOptions, getWorkflow, namesFrom, sampleConversations } from "@/lib/workflows/service";
import { first, type SearchParams } from "@/lib/campaigns/ui";
import { deleteWorkflowAction, toggleWorkflowAction } from "../actions";
import { Flash, NotEntitled, PageHead, istTime, requireWorkflowsPage } from "../ui";
import Builder from "./Builder";
import ApprovalPanel from "@/components/studio/ApprovalPanel";
import BusinessDecision from "@/components/studio/BusinessDecision";
import { latestReview } from "@/lib/studio";

export const dynamic = "force-dynamic";
export const metadata = { title: "Workflow" };

export default async function WorkflowPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const { ctx, db, access, canEdit } = await requireWorkflowsPage();
  const w = await getWorkflow(db, ctx.tenantId, id);
  if (!w) notFound();
  const [options, samples] = await Promise.all([builderOptions(db, ctx.tenantId), sampleConversations(db, ctx.tenantId)]);
  const live = w.definition ? validateDefinition(w.definition) : null;
  const review = await latestReview(db, ctx.tenantId, { workflowId: w.id });

  return (
    <main className="page max-w-5xl">
      <PageHead title={w.name} back={{ href: "/workflows", label: "Workflows" }}
        sub={w.published ? <>Version {w.current_version} · {w.enabled ? <span className="font-medium text-green-700">switched on</span> : "switched off"}{w.draft ? " · you have unpublished changes" : ""}</> : "Not published yet. Fill in the steps, test it, then publish."}
        actions={<>
          <Link href={`/workflows/${w.id}/runs`} className="btn-secondary">Run history</Link>
          {canEdit && w.published && (
            <form action={toggleWorkflowAction}><input type="hidden" name="id" value={w.id} /><input type="hidden" name="back" value="detail" /><input type="hidden" name="enabled" value={String(!w.enabled)} />
              <button className={w.enabled ? "btn-secondary" : "btn-primary"}>{w.enabled ? "Switch off" : "Switch on"}</button></form>
          )}
        </>} />
      <Flash ok={first(sp.ok)} error={first(sp.error)} />
      {!access.entitled && <NotEntitled />}

      {canEdit && <div className="mt-6"><ApprovalPanel kind="workflow" id={w.id} review={review} currentVersion={w.current_version} liveVersion={null} on={w.enabled} /></div>}
      {!ctx.team && review?.status === "waiting" && (
        <section className="card mt-6 border-amber-300" aria-labelledby="approve-h">
          <h2 id="approve-h" className="card-title">Read what it does below, then approve</h2>
          {review.teamNote && <p className="mt-1 text-sm text-slate-700">From our team: {review.teamNote}</p>}
          <BusinessDecision review={review} back={`/workflows/${w.id}`} canAnswer={ctx.role !== "viewer"} />
        </section>
      )}

      {canEdit ? (
        <Builder id={w.id} initialName={w.name} initial={w.draft ?? w.definition ?? { schemaVersion: 1, trigger: null, steps: [] }} options={options} samples={samples} hasDraft={!!w.draft} />
      ) : (
        <section className="card mt-6" aria-labelledby="ro">
          <h2 id="ro" className="card-title">What this workflow does</h2>
          {live?.ok ? <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm text-slate-800">{describeDefinition(live.definition, namesFrom(options)).map((l, i) => <li key={i} className={l.startsWith("  ") ? "ml-4 list-none" : ""}>{l.trim()}</li>)}</ol>
            : <p className="mt-2 text-sm text-slate-600">Nothing published yet.</p>}
          <p className="mt-4 text-xs text-slate-500">Our team makes changes to workflows. <Link href="/agents/request?kind=workflow" className="text-brand underline">Ask for a change</Link>.</p>
        </section>
      )}

      {w.versions.length > 0 && (
        <section className="card mt-6" aria-labelledby="versions">
          <h2 id="versions" className="card-title">Published versions</h2>
          <ul className="mt-2 space-y-1 text-sm text-slate-700">{w.versions.map(v => <li key={v.version}>Version {v.version} · {istTime(v.created_at)}{v.created_by_name ? ` · ${v.created_by_name}` : ""}{v.version === w.current_version ? <span className="badge-green ml-2">live</span> : null}</li>)}</ul>
        </section>
      )}

      {canEdit && (
        <form action={deleteWorkflowAction} className="mt-6">
          <input type="hidden" name="id" value={w.id} />
          <details><summary className="cursor-pointer text-sm text-red-700">Delete this workflow</summary>
            <p className="mt-2 text-sm text-slate-600">This removes the workflow, its versions and its run history. Calls and messages already sent are not affected.</p>
            <button className="btn-danger mt-2">Delete permanently</button></details>
        </form>
      )}
    </main>
  );
}
