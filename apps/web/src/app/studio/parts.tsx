import { STAGE_LABEL, type AgentLine, type Stage } from "@/lib/owner";
import { workForAction } from "./actions";

export const STAGE_BADGE: Record<Stage, string> = { building: "badge-slate", testing: "badge-amber", changes: "badge-red", okay: "badge-green", live: "badge-green" };

/** Step inside a business and go to one of its pages. */
export function Open({ tenantId, to, label, primary, preview, quiet }: { tenantId: string; to: string; label: string; primary?: boolean; preview?: boolean; quiet?: boolean }) {
  return (
    <form action={workForAction}>
      <input type="hidden" name="tenantId" value={tenantId} /><input type="hidden" name="to" value={to} />{preview && <input type="hidden" name="preview" value="1" />}
      <button className={quiet ? "text-left font-semibold text-slate-900 hover:text-brand" : primary ? "btn-primary" : "btn-secondary"}>{label}</button>
    </form>
  );
}

export function StageBadge({ a }: { a: AgentLine }) {
  return <span className={STAGE_BADGE[a.stage]}>{a.paused && a.stage === "live" ? "Paused" : STAGE_LABEL[a.stage]}</span>;
}

/** One agent on the board or on a business's page. */
export function AgentCard({ a, showBusiness = true }: { a: AgentLine; showBusiness?: boolean }) {
  return (
    <article className="rounded-xl border border-slate-200 bg-white p-3 shadow-soft">
      <Open quiet tenantId={a.tenantId} to={`/agents/${a.id}${a.stage === "building" ? "" : "?tab=test"}`} label={a.name} />
      {showBusiness && <p className="text-sm text-slate-600">{a.tenantName}</p>}
      <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
        <StageBadge a={a} />
        {a.liveAlready && a.stage !== "live" && <span>live now, testing a change</span>}
        {(a.stage === "testing" || a.stage === "okay" || a.stage === "changes") && <span className="tabular-nums">{a.testsByClient} of {a.testLimit} test calls</span>}
      </p>
      {a.stage === "changes" && a.note && <p className="mt-1.5 line-clamp-3 text-sm text-slate-700">{a.note}</p>}
    </article>
  );
}
