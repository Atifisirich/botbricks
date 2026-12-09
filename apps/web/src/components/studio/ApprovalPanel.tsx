import type { Review } from "@/lib/studio";
import { dateTimeIst } from "@/lib/billing/format";
import { goLiveAction, recordApprovalAction, sendAgentAction, sendWorkflowAction } from "@/app/studio/actions";

/** The team's box on an agent or workflow: where it stands with the business and the next step. */
export default function ApprovalPanel({ kind, id, review, currentVersion, liveVersion, on, testedHint }: {
  kind: "agent" | "workflow"; id: string; review: Review | null; currentVersion: number; liveVersion: number | null;
  /** Switched on right now. */ on: boolean; testedHint?: string;
}) {
  const back = `/${kind === "agent" ? "agents" : "workflows"}/${id}`;
  const hidden = <><input type="hidden" name="back" value={back} /><input type="hidden" name={kind === "agent" ? "agentId" : "workflowId"} value={id} />{review && <input type="hidden" name="reviewId" value={review.id} />}</>;
  const upToDate = on && (kind === "agent" ? liveVersion === currentVersion : review?.status === "live" && review.version === currentVersion);
  const stale = review && review.version !== currentVersion;
  const canSend = !upToDate && currentVersion > 0 && (!review || stale || review.status === "changes" || review.status === "live");
  return (
    <section aria-labelledby="approval-h" className="card border-brand-200">
      <h2 id="approval-h" className="card-title">Approval</h2>
      <p className="mt-1 text-sm text-slate-700">
        {upToDate ? <>Version {currentVersion} is live and matches what is saved.</>
          : review?.status === "waiting" ? <>Version {review.version} was sent on {dateTimeIst(review.sentAt)}. Waiting for the business to answer.</>
          : review?.status === "approved" ? <>Version {review.version} is approved{review.byTeam ? " (recorded by your team)" : " by the business"}. {kind === "agent" ? "Switch it on when you are ready." : "Use Switch on above."}</>
          : review?.status === "changes" ? <>The business asked for changes to version {review.version}.</>
          : currentVersion === 0 ? <>Publish the workflow, then send it for approval.</>
          : <>Version {currentVersion} has not been sent to the business yet.</>}
        {kind === "agent" && liveVersion && !upToDate && <> Calls still use version {liveVersion}.</>}
      </p>
      {review?.customerNote && <p className="mt-2 whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-sm text-slate-800">{review.customerNote}</p>}

      {review?.status === "approved" && kind === "agent" && <form action={goLiveAction} className="mt-3">{hidden}<button className="btn-primary">Go live with version {review.version}</button></form>}

      {canSend && (
        <form action={kind === "agent" ? sendAgentAction : sendWorkflowAction} className="mt-3 space-y-2">
          {hidden}
          <label className="block"><span className="label">Note to the business (optional)</span><input name="note" maxLength={1000} className="input" placeholder="What changed, or what to listen for" /></label>
          <button className="btn-primary">Send version {currentVersion} for approval</button>
          {testedHint && <p className="text-xs text-slate-500">{testedHint}</p>}
        </form>
      )}

      {review?.status === "waiting" && (
        <details className="mt-3">
          <summary className="cursor-pointer text-sm font-medium text-brand">They answered by phone or in person</summary>
          <form action={recordApprovalAction} className="mt-2 space-y-2">
            {hidden}
            <label className="block"><span className="label">Who said what, and when</span><input name="note" required maxLength={1000} className="input" placeholder="Principal approved on the phone, 3 pm" /></label>
            <div className="flex flex-wrap gap-2"><button name="decision" value="approved" className="btn-secondary">Record approval</button><button name="decision" value="changes" className="btn-secondary">Record changes asked</button></div>
          </form>
        </details>
      )}
    </section>
  );
}
