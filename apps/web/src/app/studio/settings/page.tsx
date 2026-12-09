import Tabs from "@/components/Tabs";
import { SETTING_TABS } from "@/lib/admin-tabs";
import { pool } from "@/lib/db";
import { requirePlatformAdminSession } from "@/lib/session";
import { listTeam } from "@/lib/studio";
import { Banner } from "../../agents/ui";
import { addTeammateAction, removeTeammateAction } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Settings" };

export default async function Settings({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  await requirePlatformAdminSession();
  const team = await listTeam(pool);
  return (
    <main className="page max-w-3xl space-y-5">
      <Tabs label="Pages in this section" tabs={SETTING_TABS} current="/studio/settings" />
      <header><h1 className="page-title">Your team</h1><p className="page-sub">Teammates can build and test agents and dashboards. Only you can make one live, and only you see money, prices and keys.</p><Banner msg={sp.ok} error={sp.error} /></header>
      <section className="card">
        {team.length === 0 ? <p className="text-sm text-slate-600">No teammates. You can do everything yourself.</p> : <ul className="divide-y divide-slate-100 text-sm">{team.map(m => (
          <li key={m.email} className="flex items-center justify-between gap-3 py-2"><span className="min-w-0 break-all">{m.email}</span>
            <form action={removeTeammateAction}><input type="hidden" name="email" value={m.email} /><button className="text-red-700 hover:underline">Remove</button></form></li>))}</ul>}
        <form action={addTeammateAction} className="mt-3 flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3">
          <label className="min-w-[16rem] flex-1"><span className="label">Teammate&apos;s email</span><input name="email" type="email" required className="input" placeholder="name@example.com" /></label>
          <button className="btn-primary">Add teammate</button>
        </form>
      </section>
    </main>
  );
}
