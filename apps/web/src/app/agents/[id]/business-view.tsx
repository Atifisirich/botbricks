import Link from "next/link";
import type { AgentDetail } from "@/lib/agents/store";
import type { AgentConfig } from "@/lib/agents/schema";
import { latestReview, testCalls } from "@/lib/studio";
import { listTestNumbers, usageOf } from "@/lib/testing";
import { pool, query } from "@/lib/db";
import type { Session } from "@/lib/session";
import { LANGUAGES } from "@/lib/agents/constants";
import BusinessDecision from "@/components/studio/BusinessDecision";
import { TestCallList, TestNumbers } from "@/components/studio/TestKit";
import { clientTestAction } from "@/app/studio/actions";
import { Banner } from "../ui";

/** What a business sees: try it while it is in test mode, say okay or what to change, and use it once live. Nothing here edits the agent. */
export default async function BusinessView({ s, agent, msg, error }: { s: Session; agent: AgentDetail; msg?: string; error?: string }) {
  const [review, row] = await Promise.all([
    latestReview(pool, s.tenantId, { agentId: agent.id }),
    query<{ live_version: number | null }>("select live_version from agents where id=$1 and tenant_id=$2", [agent.id, s.tenantId]),
  ]);
  const testing = review && ["waiting", "approved", "changes"].includes(review.status) ? review : null;
  // In test mode they see what is saved now; otherwise the version in use.
  const version = testing ? agent.currentVersion : row[0]?.live_version ?? (agent.status === "draft" ? null : agent.currentVersion);
  const config = version == null ? null : (await query<{ config: AgentConfig }>("select config from agent_versions where agent_id=$1 and tenant_id=$2 and version=$3", [agent.id, s.tenantId, version]))[0]?.config ?? null;
  const [usage, numbers, calls] = testing ? await Promise.all([usageOf(pool, s.tenantId, agent.id), listTestNumbers(pool, s.tenantId), testCalls(pool, s.tenantId, agent.id)]) : [null, [], []];
  const live = agent.status === "active";
  const state = testing?.status === "waiting" ? ["Ready for you to test", "badge-amber"]
    : testing?.status === "approved" ? ["You said okay", "badge-green"]
    : testing?.status === "changes" ? ["Being changed", "badge-amber"]
    : live ? ["Live", "badge-green"] : agent.status === "paused" ? ["Paused", "badge-slate"] : ["Being built", "badge-slate"];
  const askChange = `/agents/request?kind=change&about=${encodeURIComponent(agent.name)}`;
  const canWrite = s.role !== "viewer";
  const back = `/agents/${agent.id}`;

  return (
    <main className="page max-w-3xl space-y-6">
      <div>
        <Link href="/agents" className="text-sm text-brand">← My agents</Link>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <h1 className="page-title">{agent.name}</h1><span className={state[1]}>{state[0]}</span>
        </div>
        {agent.description && <p className="page-sub">{agent.description}</p>}
        <Banner msg={msg} error={error} />
      </div>

      {testing && usage && <>
        <section className="card border-amber-300" aria-labelledby="try-h">
          <h2 id="try-h" className="card-title">1. Try it</h2>
          <p className="mt-1 text-sm text-slate-700">
            This agent is in test mode. Test calls are free. {live ? "Your live agent keeps working as before while you try the new one." : "It cannot call your contact list yet."}
          </p>
          {testing.teamNote && <p className="mt-1 text-sm text-slate-700">From our team: {testing.teamNote}</p>}
          <p className="mt-2 text-sm"><b className="tabular-nums">{usage.client.answered}</b> of {usage.limit} free test calls used.</p>
          <h3 className="mt-3 text-sm font-semibold">Your test numbers</h3>
          <div className="mt-1"><TestNumbers numbers={numbers} back={back} canEdit={canWrite} /></div>
          {canWrite && numbers.length > 0 && usage.left > 0 && (
            <form action={clientTestAction} className="mt-4 flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3">
              <input type="hidden" name="agentId" value={agent.id} />
              <label className="min-w-[14rem] flex-1"><span className="label">Which number should it call?</span>
                <select name="phone" className="input">{numbers.map(n => <option key={n.phone} value={n.phone}>{n.name} ({n.phone})</option>)}</select></label>
              <button className="btn-primary">Call now</button>
            </form>)}
          {usage.left === 0 && <p className="mt-3 text-sm text-amber-800">All free test calls are used. Tell us below if it is ready, or ask us for more.</p>}
        </section>

        <section className="card" aria-labelledby="heard-h">
          <div className="flex flex-wrap items-center justify-between gap-2"><h2 id="heard-h" className="card-title">2. See what happened</h2>
            <Link href={`/agents/${agent.id}/test-dashboard`} className="btn-secondary">Open the test dashboard</Link></div>
          <div className="mt-3"><TestCallList calls={calls} /></div>
        </section>

        <section className="card" aria-labelledby="say-h">
          <h2 id="say-h" className="card-title">3. Tell us</h2>
          {testing.status === "waiting" ? <BusinessDecision review={testing} back={back} canAnswer={canWrite} />
            : <p className="mt-1 text-sm text-slate-700">{testing.status === "approved" ? "You said okay. We will make it live and let you know." : "We are making your changes. You can keep testing; your answer will be asked again after the next change."}
              {testing.customerNote ? ` You wrote: "${testing.customerNote}"` : ""}</p>}
        </section>
      </>}

      {config ? (
        <section className="card" aria-labelledby="does-h">
          <h2 id="does-h" className="card-title">What it does</h2>
          <dl className="mt-3 space-y-3 text-sm">
            <div><dt className="text-slate-500">Speaks</dt><dd className="text-slate-900">{config.languages.map(l => LANGUAGES.find(x => x.code === l)?.label ?? l).join(", ")}</dd></div>
            <div><dt className="text-slate-500">Opens with</dt><dd className="text-slate-900">{config.openingLine}</dd></div>
            <div><dt className="text-slate-500">Writes down</dt><dd className="text-slate-900">{config.fields?.map(f => f.label).join(", ") || "The result of each call"}</dd></div>
            <div><dt className="text-slate-500">Sorts calls into</dt><dd className="text-slate-900">{config.outcomes.join(", ")}</dd></div>
          </dl>
          <details className="mt-4"><summary className="cursor-pointer text-sm font-medium text-brand">Read the full script</summary>
            <p className="mt-2 whitespace-pre-wrap rounded-xl bg-slate-50 p-3 text-sm text-slate-800">{config.instructions}</p></details>
        </section>
      ) : (
        <section className="card"><h2 className="card-title">We are building this agent</h2><p className="mt-1 text-sm text-slate-600">When it is ready you can try it here, free, on your own numbers.</p></section>
      )}

      <div className="flex flex-wrap gap-3">
        {live && <Link href="/campaigns/new" className="btn-primary">Start a campaign</Link>}
        <Link href={askChange} className="btn-secondary">Ask for a change</Link>
      </div>
    </main>
  );
}
