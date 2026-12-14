"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { formatInr } from "@botbricks/core";

export interface ProgressData {
  status: string; total: number; pending: number; retry: number; dialing: number; done: number; skippedDnc: number;
  callsPlaced: number; answered: number; spentPaise: number; percent: number;
}
const inr = (p: number | string) => formatInr(p);

/** Polls the progress endpoint every 5 s while the campaign is active. */
export default function LiveProgress({ id, initial }: { id: string; initial: ProgressData }) {
  const [p, setP] = useState(initial); const [stale, setStale] = useState(false);
  const active = p.status === "running" || p.status === "paused";
  useEffect(() => {
    if (!active) return;
    let live = true;
    const tick = async () => {
      try { const r = await fetch(`/campaigns/${id}/progress`, { cache: "no-store" }); if (!r.ok) throw new Error(); const d = await r.json(); if (live) { setP(d); setStale(false); } }
      catch { if (live) setStale(true); }
    };
    const t = setInterval(tick, 5000); return () => { live = false; clearInterval(t); };
  }, [id, active]);
  const callable = p.total - p.skippedDnc;
  return (
    <section aria-label="Live progress" className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
      <div className="mb-2 flex items-center justify-between text-sm"><span className="font-medium">{p.percent}% complete</span><span className="text-slate-500">{stale ? "Reconnecting…" : active ? "Updating live" : "Final"}</span></div>
      <div className="h-3 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-valuenow={p.percent} aria-valuemin={0} aria-valuemax={100}><div className="h-full bg-brand transition-all" style={{ width: `${p.percent}%` }} /></div>
      <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4 lg:grid-cols-6">
        <Stat k="Contacts to call" v={callable} /><Stat k="Waiting" v={p.pending} /><Stat k="Retry later" v={p.retry} /><Stat k="On a call" v={p.dialing} /><Stat k="Finished" v={p.done} /><Stat k="Skipped (do not contact)" v={p.skippedDnc} />
        <Stat k="Calls placed" v={p.callsPlaced} /><Stat k="Answered" v={p.answered} />
        <div><dt className="text-slate-500">Spent so far</dt><dd className="text-lg font-semibold"><Link href={`/billing/spend?campaign=${id}`} className="text-brand underline">{inr(p.spentPaise)}</Link> <span className="text-xs font-normal text-slate-500">excl. GST</span></dd></div>
      </dl>
    </section>
  );
}
const Stat = ({ k, v }: { k: string; v: number }) => <div><dt className="text-slate-500">{k}</dt><dd className="text-lg font-semibold">{v.toLocaleString("en-IN")}</dd></div>;
