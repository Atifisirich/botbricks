import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { agentSlotsUsed, listTemplates, type TemplateRow } from "@/lib/agents/store";
import { AGENT_SLOTS } from "@botbricks/core";
import { allowedBranches } from "@/lib/auth/branch";
import { pool } from "@/lib/db";
import { createAgentAction } from "../actions";
import { Banner } from "../ui";

export const dynamic = "force-dynamic";

function Card({ t, branchId }: { t: TemplateRow; branchId?: string }) {
  return (
    <form action={createAgentAction} className="flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
      <input type="hidden" name="templateId" value={t.id} />{branchId && <input type="hidden" name="branchId" value={branchId} />}
      <div><div className="font-medium">{t.name}</div>{t.description && <p className="mt-1 text-sm text-slate-600">{t.description}</p>}
        {t.categoryName && !t.inYourCategory && <p className="mt-1 text-xs text-slate-400">{t.categoryName}</p>}</div>
      <button className="mt-3 self-start rounded-md border border-brand px-3 py-1.5 text-sm text-brand hover:bg-blue-50">Use this template</button>
    </form>
  );
}

export default async function NewAgent({ searchParams }: { searchParams: Promise<{ error?: string; branch?: string }> }) {
  const sp = await searchParams, s = await getSession();
  if (!s.isTeam) redirect("/agents/request");
  if (s.role === "viewer") redirect("/agents?error=" + encodeURIComponent("Your role is read-only. Ask an admin or agent manager to create agents."));
  if (await agentSlotsUsed(pool, s.tenantId) >= AGENT_SLOTS) redirect("/agents?error=" + encodeURIComponent(`All ${AGENT_SLOTS} agent slots are in use. Remove an agent to create another.`));
  const { mine, others } = await listTemplates(s.tenantId);
  // Branch-restricted members: the agent is created in their branch (one branch: automatic; several: they pick via ?branch=).
  const branches = s.branchIds.length ? await allowedBranches(pool, s.tenantId, s.branchIds) : [];
  const chosen = s.branchIds.length === 1 ? s.branchIds[0] : branches.find(b => b.id === sp.branch)?.id;
  const needsChoice = s.branchIds.length > 1 && !chosen;
  return (
    <main className="mx-auto max-w-6xl p-4 sm:p-6">
      <Link href="/agents" className="text-sm text-brand">← Calling Agents</Link>
      <h1 className="mt-2 text-2xl font-semibold">New calling agent</h1>
      <p className="mt-1 text-sm text-slate-600">Tell the AI what you want to find out and see. It builds the calling agent and its dashboard together. Or pick a template.</p>
      <Banner error={sp.error} />
      {needsChoice && <form className="mt-4 flex items-end gap-2" method="get"><label className="text-sm font-medium">Which branch is this agent for?
        <select name="branch" className="mt-1 block rounded-md border border-slate-300 px-3 py-2 text-sm" required defaultValue="">
          <option value="" disabled>Choose a branch...</option>{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
        <button className="rounded-md border border-slate-300 px-3 py-2 text-sm">Continue</button></form>}
      {!needsChoice && <>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <form action={createAgentAction}>
          <input type="hidden" name="ai" value="1" />{chosen && <input type="hidden" name="branchId" value={chosen} />}
          <button className="rounded-md bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">Build it by chatting with AI</button>
        </form>
        <Link href={chosen ? `/agents/new/describe?branch=${chosen}` : "/agents/new/describe"} className="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium hover:bg-slate-50">Describe it and we write it</Link>
        <Link href={chosen ? `/agents/new/describe?upload=1&branch=${chosen}` : "/agents/new/describe?upload=1"} className="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium hover:bg-slate-50">Upload a PDF and we write it</Link>
        <form action={createAgentAction}>
          <input type="hidden" name="templateId" value="" />{chosen && <input type="hidden" name="branchId" value={chosen} />}
          <button className="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium hover:bg-slate-50">Start from a blank agent</button>
        </form>
      </div>
      {mine.length > 0 && <section className="mt-8"><h2 className="mb-3 text-lg font-medium">Recommended for your business</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{mine.map(t => <Card key={t.id} t={t} branchId={chosen} />)}</div></section>}
      {others.length > 0 && <section className="mt-8"><h2 className="mb-3 text-lg font-medium">{mine.length ? "Other templates" : "Templates"}</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{others.map(t => <Card key={t.id} t={t} branchId={chosen} />)}</div></section>}
      </>}
    </main>
  );
}
