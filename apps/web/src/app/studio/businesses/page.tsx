import Link from "next/link";
import { pool } from "@/lib/db";
import { requireTeamSession } from "@/lib/session";
import { businesses } from "@/lib/owner";
import { formatInr } from "@/lib/billing/format";

export const dynamic = "force-dynamic";
export const metadata = { title: "Businesses" };

export default async function Businesses() {
  const s = await requireTeamSession();
  const all = await businesses(pool);
  return (
    <main className="page max-w-4xl">
      <h1 className="page-title">Businesses</h1>
      <p className="page-sub">Open one to see everything about it.</p>
      {all.length === 0 ? <p className="mt-5 text-sm text-slate-600">No businesses yet. They appear here when someone signs up.</p> : (
        <ul className="mt-5 divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">
          {all.map(b => (
            <li key={b.id}>
              <Link href={`/studio/businesses/${b.id}`} className="flex flex-wrap items-center justify-between gap-3 p-4 hover:bg-slate-50">
                <span className="min-w-0 flex-1 basis-56">
                  <span className="font-semibold text-slate-900">{b.name}</span>
                  {b.status !== "active" && <span className="badge-red ml-2">{b.status}</span>}
                  {b.own && <span className="badge-slate ml-2">your own practice workspace</span>}
                  {b.requests > 0 && <span className="badge-amber ml-2">{b.requests} new {b.requests === 1 ? "request" : "requests"}</span>}
                  <span className="mt-0.5 block text-sm text-slate-600">{b.live} live, {b.testing} in test, {b.building} being built</span>
                </span>
                {s.isPlatformAdmin && <span className="text-sm tabular-nums text-slate-700">Wallet {formatInr(b.walletPaise)}</span>}
              </Link>
            </li>))}
        </ul>)}
    </main>
  );
}
