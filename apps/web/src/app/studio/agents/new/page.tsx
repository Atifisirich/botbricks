import Link from "next/link";
import { pool } from "@/lib/db";
import { requireTeamSession } from "@/lib/session";
import { businesses, SLOTS } from "@/lib/owner";
import { Banner } from "../../../agents/ui";
import { newAgentAction } from "../../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "New agent" };

export default async function NewAgent({ searchParams }: { searchParams: Promise<{ error?: string; business?: string }> }) {
  const sp = await searchParams;
  await requireTeamSession();
  const all = await businesses(pool);
  const used = (b: (typeof all)[number]) => b.live + b.building + b.testing;
  return (
    <main className="page max-w-2xl">
      <Link href="/studio/agents" className="text-sm text-brand">← Agents</Link>
      <h1 className="page-title mt-2">New agent</h1>
      <p className="page-sub">Say who it is for. The script, the details noted and the dashboard are all about that business.</p>
      <Banner error={sp.error} />
      <form action={newAgentAction} className="card mt-5 space-y-4">
        <label className="block"><span className="label">Business</span>
          <select name="tenantId" required className="input" defaultValue={sp.business ?? ""}>
            <option value="" disabled>Choose a business…</option>
            {all.map(b => <option key={b.id} value={b.id}>{b.name}{b.own ? " (your own practice workspace)" : ""}{b.live + b.building >= SLOTS ? " (all slots used)" : ` (${used(b)} agents)`}</option>)}
          </select></label>
        <label className="block"><span className="label">Agent name</span><input name="name" maxLength={120} className="input" placeholder="For example: Priya, admission follow-up" /></label>
        <button className="btn-primary btn-lg">Create and start building</button>
        <p className="text-xs text-slate-500">Each business has {SLOTS} agent slots. Next you can paste their script to the AI helper, which writes the first draft.</p>
      </form>
    </main>
  );
}
