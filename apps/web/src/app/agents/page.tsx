import Link from "next/link";
import { getSession } from "@/lib/session";
import { listAgents, type AgentStatus } from "@/lib/agents/store";
import { AGENT_SLOTS } from "@botbricks/core";
import { removeAgentAction, setStatusAction } from "./actions";
import { Banner } from "./ui";
import BusinessList from "./business-list";

export const dynamic = "force-dynamic";
const BADGE: Record<AgentStatus, string> = { draft: "bg-slate-200 text-slate-700", active: "bg-green-100 text-green-800", paused: "bg-amber-100 text-amber-800", archived: "bg-slate-100 text-slate-500" };

export default async function Agents({ searchParams }: { searchParams: Promise<{ msg?: string; ok?: string; error?: string }> }) {
  const sp = await searchParams, s = await getSession(), canWrite = s.role !== "viewer";
  if (!s.isTeam) return <BusinessList s={s} msg={sp.msg ?? sp.ok} error={sp.error} />;
  const { agents, activeCount, maxActive, hasEntitlement, expired, slotsUsed } = await listAgents(s.tenantId, s.branchIds);
  const full = activeCount >= maxActive, noSlot = slotsUsed >= AGENT_SLOTS;
  return (
    <main className="mx-auto max-w-6xl p-4 sm:p-6">
      <Link href="/" className="text-sm text-brand">← Home</Link>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Agents of {s.tenantName}</h1>
          <p className="mt-1 text-sm text-slate-600" data-testid="active-count">
            {hasEntitlement ? <><strong>{activeCount}</strong> of <strong>{maxActive}</strong> active agents used{full ? " – pause one or upgrade to activate another." : "."} Drafts and paused agents do not count.</> : "No Calling Agents plan yet. Build drafts now; test calls and going live need a plan."}
            {expired && <span className="ml-1 text-red-700">Your plan has expired.</span>}
          </p>
          <p className="mt-1 text-sm text-slate-600">{slotsUsed > AGENT_SLOTS ? <>You have <strong>{slotsUsed}</strong> agents and the limit is <strong>{AGENT_SLOTS}</strong>. To create a new one, remove agents until fewer than {AGENT_SLOTS} are left.</> : <><strong>{slotsUsed}</strong> of <strong>{AGENT_SLOTS}</strong> agent slots used, drafts included.{noSlot ? " Remove an agent to create another." : ""}</>}</p>
        </div>
        {canWrite && !noSlot && <Link href="/agents/new" className="rounded-md bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">New agent</Link>}
      </div>
      <Banner msg={sp.msg} error={sp.error} />
      {agents.length === 0 ? (
        <div className="mt-8 rounded-lg border border-dashed border-slate-300 bg-white p-10 text-center">
          <p className="font-medium">No agents yet</p>
          <p className="mt-1 text-sm text-slate-600">Start from a ready-made template for your business, or build one from scratch.</p>
          {canWrite && <Link href="/agents/new" className="mt-4 inline-block rounded-md bg-brand px-4 py-2 text-sm font-medium text-white">Create your first agent</Link>}
        </div>
      ) : (
        <ul className="mt-6 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white shadow-sm">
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
                {canWrite && a.status === "paused" && (
                  <form action={setStatusAction}><input type="hidden" name="agentId" value={a.id} /><input type="hidden" name="to" value="active" />
                    <button className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700">Switch on again</button></form>
                )}
                {canWrite && (
                  <details className="relative">
                    <summary className="cursor-pointer list-none rounded-md border border-red-300 px-3 py-1.5 text-sm text-red-700 hover:bg-red-50">Remove</summary>
                    <div className="absolute right-0 z-10 mt-1 w-64 rounded-md border border-slate-200 bg-white p-3 text-sm shadow-lg">
                      <p>Remove <strong>{a.name}</strong>? Past calls and results are kept. This cannot be undone.</p>
                      <form action={removeAgentAction} className="mt-2"><input type="hidden" name="agentId" value={a.id} />
                        <button className="rounded-md bg-red-600 px-3 py-1.5 font-medium text-white hover:bg-red-700">Yes, remove</button></form>
                    </div>
                  </details>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
