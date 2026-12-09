import Link from "next/link";
import type { AgentDetail } from "@/lib/agents/store";
import type { AgentConfig } from "@/lib/agents/schema";
import { latestReview, testCalls } from "@/lib/studio";
import { pool, query } from "@/lib/db";
import type { Session } from "@/lib/session";
import { LANGUAGES } from "@/lib/agents/constants";
import { dateTimeIst } from "@/lib/billing/format";
import BusinessDecision from "@/components/studio/BusinessDecision";
import { Banner } from "../ui";

/** What a business sees: what the agent says and records, the test call, and the approval. Nothing here edits the agent. */
export default async function BusinessView({ s, agent, msg, error }: { s: Session; agent: AgentDetail; msg?: string; error?: string }) {
  const [review, row] = await Promise.all([
    latestReview(pool, s.tenantId, { agentId: agent.id }),
    query<{ live_version: number | null }>("select live_version from agents where id=$1 and tenant_id=$2", [agent.id, s.tenantId]),
  ]);
  const asking = review?.status === "waiting" || review?.status === "approved" ? review : null;
  // Show the version being approved; otherwise the one in use.
  const version = asking?.version ?? row[0]?.live_version ?? (agent.status === "draft" ? null : agent.currentVersion);
  const config = version == null ? null : (await query<{ config: AgentConfig }>("select config from agent_versions where agent_id=$1 and tenant_id=$2 and version=$3", [agent.id, s.tenantId, version]))[0]?.config ?? null;
  const calls = asking ? await testCalls(pool, s.tenantId, agent.id, asking.version) : [];
  const state = review?.status === "waiting" ? ["Needs your approval", "badge-amber"]
    : review?.status === "approved" ? ["Approved, being switched on", "badge-green"]
    : review?.status === "changes" ? ["Being changed", "badge-amber"]
    : agent.status === "active" ? ["Live", "badge-green"] : agent.status === "paused" ? ["Paused", "badge-slate"] : ["Being built", "badge-slate"];
  const askChange = `/agents/request?kind=change&about=${encodeURIComponent(agent.name)}`;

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

      {review?.status === "waiting" && (
        <section className="card border-amber-300" aria-labelledby="approve-h">
          <h2 id="approve-h" className="card-title">Listen, then approve</h2>
          {review.teamNote && <p className="mt-1 text-sm text-slate-700">From our team: {review.teamNote}</p>}
          {calls.length === 0 ? <p className="mt-2 text-sm text-slate-600">The test call is not available here. Our team can call you again.</p> : (
            <ul className="mt-3 space-y-3">{calls.slice(0, 3).map(c => (
              <li key={c.id} className="rounded-xl bg-slate-50 p-3 text-sm">
                <p className="flex flex-wrap items-center justify-between gap-2"><span>Test call, {dateTimeIst(c.at)}</span><Link href={`/results/call/${c.id}`} className="font-medium text-brand hover:underline">Read what was said</Link></p>
                {c.hasRecording && <audio controls preload="none" src={`/api/recordings/${c.id}`} className="mt-2 w-full"><a href={`/api/recordings/${c.id}`}>Play recording</a></audio>}
              </li>))}</ul>)}
          <BusinessDecision review={review} back={`/agents/${agent.id}`} canAnswer={s.role !== "viewer"} />
        </section>
      )}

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
        <section className="card"><h2 className="card-title">We are building this agent</h2><p className="mt-1 text-sm text-slate-600">You will be asked to listen to a test call and approve it here.</p></section>
      )}

      <div className="flex flex-wrap gap-3">
        {agent.status === "active" && <Link href="/campaigns/new" className="btn-primary">Start a campaign</Link>}
        <Link href={askChange} className="btn-secondary">Ask for a change</Link>
      </div>
    </main>
  );
}
