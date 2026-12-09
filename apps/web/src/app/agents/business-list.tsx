import Link from "next/link";
import { listAgentCards } from "@/lib/agent-cards";
import { pool } from "@/lib/db";
import type { Session } from "@/lib/session";
import { Banner } from "./ui";

/** The business's agents: what is live, what waits for them, what we are building. */
export default async function BusinessList({ s, msg, error }: { s: Session; msg?: string; error?: string }) {
  const agents = await listAgentCards(pool, s.tenantId, s.branchIds);
  return (
    <main className="page max-w-4xl">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div><h1 className="page-title">My agents</h1><p className="page-sub">Our team builds and trains these for you. Try each one free in test mode, then tell us when it is okay to go live.</p></div>
        <Link href="/agents/request" className="btn-primary btn-lg">Ask for an agent</Link>
      </header>
      <Banner msg={msg} error={error} />
      {agents.length === 0 ? (
        <div className="empty mt-8"><p className="card-title">No agent yet</p><p className="mt-1 text-sm text-slate-600">Tell us what you want the calls to achieve and we will build it.</p></div>
      ) : (
        <ul className="mt-6 space-y-3">
          {agents.map(a => (
            <li key={a.id} className="card flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1 basis-64">
                <p className="flex flex-wrap items-center gap-2"><span className="card-title">{a.name}</span><span className={a.badge}>{a.state}</span></p>
                {a.description && <p className="mt-1 text-sm text-slate-600">{a.description}</p>}
              </div>
              <Link href={`/agents/${a.id}`} className={a.needsYou ? "btn-primary" : "btn-secondary"}>{a.needsYou ? "Try it" : "View"}</Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
