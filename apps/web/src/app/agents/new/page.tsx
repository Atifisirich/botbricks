import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { listTemplates, type TemplateRow } from "@/lib/agents/store";
import { createAgentAction } from "../actions";
import { Banner } from "../ui";

export const dynamic = "force-dynamic";

function Card({ t }: { t: TemplateRow }) {
  return (
    <form action={createAgentAction} className="flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
      <input type="hidden" name="templateId" value={t.id} />
      <div><div className="font-medium">{t.name}</div>{t.description && <p className="mt-1 text-sm text-slate-600">{t.description}</p>}
        {t.categoryName && !t.inYourCategory && <p className="mt-1 text-xs text-slate-400">{t.categoryName}</p>}</div>
      <button className="mt-3 self-start rounded-md border border-brand px-3 py-1.5 text-sm text-brand hover:bg-blue-50">Use this template</button>
    </form>
  );
}

export default async function NewAgent({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const sp = await searchParams, s = await getSession();
  if (s.role === "viewer") redirect("/agents?error=" + encodeURIComponent("Your role is read-only. Ask an admin or agent manager to create agents."));
  const { mine, others } = await listTemplates(s.tenantId);
  return (
    <main className="mx-auto max-w-6xl p-4 sm:p-6">
      <Link href="/agents" className="text-sm text-brand">← Calling Agents</Link>
      <h1 className="mt-2 text-2xl font-semibold">New calling agent</h1>
      <p className="mt-1 text-sm text-slate-600">Pick a template to start fast. You can change everything afterwards.</p>
      <Banner error={sp.error} />
      <form action={createAgentAction} className="mt-6">
        <input type="hidden" name="templateId" value="" />
        <button className="rounded-md bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-dark">Start from a blank agent</button>
      </form>
      {mine.length > 0 && <section className="mt-8"><h2 className="mb-3 text-lg font-medium">Recommended for your business</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{mine.map(t => <Card key={t.id} t={t} />)}</div></section>}
      {others.length > 0 && <section className="mt-8"><h2 className="mb-3 text-lg font-medium">{mine.length ? "Other templates" : "Templates"}</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{others.map(t => <Card key={t.id} t={t} />)}</div></section>}
    </main>
  );
}
