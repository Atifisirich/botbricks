import Link from "next/link";
import { pool } from "@/lib/db";
import { requireTeamSession } from "@/lib/session";
import { agentLines, openRequests, type Stage } from "@/lib/owner";
import { Banner } from "../../agents/ui";
import { newAgentAction } from "../actions";
import { AgentCard } from "../parts";

export const dynamic = "force-dynamic";
export const metadata = { title: "Agents" };

const COLUMNS: { title: string; stages: Stage[]; empty: string }[] = [
  { title: "Building", stages: ["building"], empty: "Nothing being built." },
  { title: "In test", stages: ["testing", "changes"], empty: "Nothing with clients." },
  { title: "Client said okay", stages: ["okay"], empty: "No okays waiting." },
  { title: "Live", stages: ["live"], empty: "No live agents yet." },
];

export default async function Board({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  await requireTeamSession();
  const [lines, requests] = await Promise.all([agentLines(pool), openRequests(pool)]);
  const asked = requests.filter(r => r.kind === "calls" && !r.agentId);
  const head = (title: string, n: number) => <h2 className="text-sm font-bold text-slate-700">{title} <span className="font-normal text-slate-500">{n}</span></h2>;
  return (
    <main className="page">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="page-title">Agents</h1><p className="page-sub">Every agent, from request to live.</p></div>
        <Link href="/studio/agents/new" className="btn-primary">New agent</Link>
      </header>
      <Banner msg={sp.ok} error={sp.error} />
      <div className="mt-5 grid gap-5 sm:grid-cols-2 xl:grid-cols-5">
        <section aria-label="Requested" className="min-w-0">
          {head("Requested", asked.length)}
          <div className="mt-2 space-y-2">
            {asked.map(r => (
              <article key={r.id} className="rounded-xl border border-dashed border-slate-300 bg-white p-3">
                <p className="font-semibold text-slate-900">{r.tenantName}</p>
                <p className="mt-1 line-clamp-3 text-sm text-slate-700">{r.goal}</p>
                <form action={newAgentAction} className="mt-2"><input type="hidden" name="requestId" value={r.id} /><button className="btn-secondary">Build it</button></form>
              </article>))}
            {asked.length === 0 && <p className="text-sm text-slate-500">No new requests.</p>}
          </div>
        </section>
        {COLUMNS.map(col => {
          const mine = lines.filter(a => col.stages.includes(a.stage));
          return (
            <section key={col.title} aria-label={col.title} className="min-w-0">
              {head(col.title, mine.length)}
              <div className="mt-2 space-y-2">
                {mine.map(a => <AgentCard key={a.id} a={a} />)}
                {mine.length === 0 && <p className="text-sm text-slate-500">{col.empty}</p>}
              </div>
            </section>);
        })}
      </div>
    </main>
  );
}
