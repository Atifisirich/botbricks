"use client";
import { useState, useTransition } from "react";
import { simulateAction } from "../actions";
import type { SimulationResult } from "@/lib/agents/simulate";

/** Simulated call on the mock provider. Turns appear one by one to feel like a live transcript. */
export default function TestPanel({ agentId, disabled, hasUnsaved }: { agentId: string; disabled: boolean; hasUnsaved?: boolean }) {
  const [res, setRes] = useState<SimulationResult | null>(null);
  const [shown, setShown] = useState(0);
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  const run = () => start(async () => {
    setErr(""); setRes(null); setShown(0);
    const r = await simulateAction(agentId);
    if (!r.ok) { setErr(r.message); return; }
    setRes(r.result);
    r.result.turns.forEach((_, i) => setTimeout(() => setShown(i + 1), 700 * (i + 1)));
    setTimeout(() => setShown(r.result.turns.length + 1), 700 * (r.result.turns.length + 1));
  });
  const done = res && shown > res.turns.length;
  return (
    <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm sm:p-5" aria-labelledby="test-h">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h2 id="test-h" className="text-lg font-medium">Simulated call</h2>
          <p className="text-sm text-slate-600">Simulates a call using your last saved settings. No real call is made and nothing is billed.</p></div>
        <button type="button" disabled={disabled || pending} onClick={run} className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{pending ? "Starting…" : res ? "Run again" : "Simulate a call"}</button>
      </div>
      {err && <div role="alert" className="mt-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{err}</div>}
      {res && (
        <div className="mt-4 grid gap-4 lg:grid-cols-[1.6fr_1fr]">
          <div>
            <div className="space-y-2" aria-live="polite">
              {res.turns.slice(0, shown).map((t, i) => (
                <div key={i} className={`flex ${t.role === "agent" ? "justify-start" : "justify-end"}`}>
                  <div className={`max-w-[85%] rounded-lg px-3 py-2 text-sm ${t.role === "agent" ? "bg-blue-50 text-slate-900" : "bg-slate-100 text-slate-900"}`}>
                    <div className="mb-0.5 text-xs text-slate-500">{t.role === "agent" ? "Agent" : "Caller"} · {t.atSec}s</div>{t.text}</div>
                </div>
              ))}
              {!done && <p className="text-xs text-slate-400">{shown === 0 ? "Connecting…" : "On the call…"}</p>}
            </div>
            {!res.disclosureOk && <p className="mt-2 text-sm text-red-700">Warning: the opening line is missing the AI disclosure. Save the agent to add it.</p>}
          </div>
          {done && (
            <aside className="rounded-md border border-slate-200 bg-slate-50 p-3 text-sm">
              <h3 className="font-medium">Result</h3>
              <dl className="mt-2 space-y-1">
                <div className="flex justify-between"><dt className="text-slate-500">Outcome</dt><dd>{res.outcome ?? "-"}</dd></div>
                <div className="flex justify-between"><dt className="text-slate-500">Duration</dt><dd>{res.durationSec}s</dd></div>
              </dl>
              <h3 className="mt-3 font-medium">Collected data</h3>
              {res.extracted.length === 0 ? <p className="mt-1 text-slate-500">No fields set up yet.</p> :
                <dl className="mt-1 space-y-1">{res.extracted.map(e => <div key={e.key} className="flex justify-between gap-3"><dt className="text-slate-500">{e.label}</dt><dd className="text-right">{e.value}</dd></div>)}</dl>}
              <p className="mt-3 text-xs text-slate-400">{res.providerNote}</p>
            </aside>
          )}
        </div>
      )}
    </section>
  );
}
