import Link from "next/link";
import { getSession } from "@/lib/session";
import { listAgents, type AgentStatus } from "@/lib/agents/store";
import { setStatusAction } from "./actions";
import { Banner } from "./ui";

export const dynamic = "force-dynamic";
const BADGE: Record<AgentStatus, string> = { draft: "bg-slate-200 text-slate-700", active: "bg-green-100 text-green-800", paused: "bg-amber-100 text-amber-800", archived: "bg-slate-100 text-slate-500" };

export default async function Agents({ searchParams }: { searchParams: Promise<{ msg?: string; error?: string }> }) {
  const sp = await searchParams, s = await getSession(), canWrite = s.role !== "viewer";
  const { agents, activeCount, maxActive, hasEntitlement, expired } = await listAgents(s.tenantId, s.branchIds);
  const full = activeCount >= maxActive;
  return (
    <main className="mx-auto max-w-6xl p-4 sm:p-6">
      <Link href="/" className="text-sm text-brand">← Home</Link>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Calling Agents</h1>
          <p className="mt-1 text-sm text-slate-600" data-testid="active-count">
            {hasEntitlement ? <><strong>{activeCount}</strong> of <strong>{maxActive}</strong> active agents used{full ? " – pause one or upgrade to activate another." : "."} Drafts and paused agents do not count.</> : "No Calling Agents plan yet. You can build drafts now and activate once a plan is added."}
            {expired && <span className="ml-1 text-red-700">Your plan has expired.</span>}
          </p>
        </div>
        {canWrite && <Link href="/agents/new" className="rounded-md bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-dark">New agent</Link>}
      </div>
      <Banner msg={sp.msg} error={sp.error} />
      {agents.length === 0 ? (
        <div className="mt-8 rounded-lg border border-dashed border-slate-300 bg-white p-10 text-center">
          <p className="font-medium">No agents yet</p>
          <p className="mt-1 text-sm text-slate-600">Start from a ready-made template for your business, or build one from scratch.</p>
          {canWrite && <Link href="/agents/new" className="mt-4 inline-block rounded-md bg-brand px-4 py-2 text-sm font-medium text-white">Create your first agent</Link>}
        </div>
      ) : (
        <ul className="mt-6 divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
          {agents.map(a => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="min-w-0">
                <Link href={`/agents/${a.id}`} className="font-medium text-brand hover:underline">{a.name}</Link>
                <span className={`ml-2 rounded px-2 py-0.5 text-xs ${BADGE[a.status]}`}>{a.status}</span>
                <span className="ml-2 text-xs text-slate-500">v{a.currentVersion}</span>
                {a.description && <p className="mt-0.5 truncate text-sm text-slate-600">{a.description}</p>}
              </div>
              <div className="flex gap-2">
                <Link href={`/agents/${a.id}`} className="rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50">{canWrite ? "Edit" : "View"}</Link>
                {canWrite && a.status === "active" && (
                  <form action={setStatusAction}><input type="hidden" name="agentId" value={a.id} /><input type="hidden" name="to" value="paused" />
                    <button className="rounded-md border border-amber-400 px-3 py-1.5 text-sm text-amber-800 hover:bg-amber-50">Pause</button></form>
                )}
                {canWrite && (a.status === "draft" || a.status === "paused") && (
                  <form action={setStatusAction}><input type="hidden" name="agentId" value={a.id} /><input type="hidden" name="to" value="active" />
                    <button className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700">Activate</button></form>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
