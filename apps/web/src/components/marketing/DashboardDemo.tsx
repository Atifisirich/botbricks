"use client";
import { useEffect, useState } from "react";

/**
 * A dashboard as the app draws it: the starter widgets an agent gets from its own questions, and the "describe a
 * chart" box. The request types itself, the new chart appears, and the loop starts again (about 4 s). Reduced
 * motion shows the finished state.
 */
const ASK = "Fees promised by grade, last 30 days";
const GRADES = [["Nursery", 42], ["Class 1", 58], ["Class 2", 51], ["Class 3", 74], ["Class 4", 63], ["Class 5", 88]] as const;
const DAYS = [12, 18, 15, 22, 19, 27, 24, 31, 28, 35, 30, 38];

export default function DashboardDemo() {
  const [n, setN] = useState(ASK.length);
  const [still, setStill] = useState(true);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const set = () => setStill(mq.matches);
    set(); mq.addEventListener("change", set);
    return () => mq.removeEventListener("change", set);
  }, []);
  useEffect(() => {
    if (still) { setN(ASK.length); return; }
    let i = 0;
    const t = setInterval(() => { i = (i + 1) % (ASK.length + 40); setN(Math.min(i, ASK.length)); }, 45);
    return () => clearInterval(t);
  }, [still]);
  const done = n >= ASK.length;
  const max = Math.max(...DAYS);

  return (
    <div data-ui="app-frame" className="frame overflow-hidden rounded-3xl border border-slate-200 bg-slate-100 shadow-[0_40px_80px_-40px_rgb(15_23_42/.35)]">
      <div className="flex items-center gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:px-5">
        <p className="min-w-0 flex-1 truncate text-sm text-slate-500">Dashboards <span aria-hidden="true">/</span> <span className="font-medium text-slate-900">Fee reminders</span></p>
        <span className="hidden rounded-full border border-slate-200 px-2.5 py-1 text-xs text-slate-600 sm:inline">Last 30 days</span>
        <span className="hidden rounded-full border border-slate-200 px-2.5 py-1 text-xs text-slate-600 md:inline">All branches</span>
      </div>

      <div className="grid gap-2.5 p-2.5 [&>*]:min-w-0 sm:grid-cols-3 sm:gap-3 sm:p-3">
        {[["Calls", "1,284", "+12%"], ["Connected", "72%", "+4%"], ["Promised", "₹9.6 lakh", "+18%"]].map(([k, v, d]) => (
          <div key={k} className="rounded-2xl bg-white p-3.5 ring-1 ring-slate-200 max-sm:[&:nth-child(2)]:hidden">
            <p className="text-xs text-slate-500">{k}</p>
            <p className="mt-0.5 font-display text-2xl font-medium tracking-tight text-slate-900">{v}</p>
            <p className="text-xs font-medium text-green-700">{d} vs last month</p>
          </div>
        ))}

        <div className="rounded-2xl bg-white p-3.5 ring-1 ring-slate-200 max-sm:hidden sm:col-span-3 lg:col-span-1">
          <p className="text-xs text-slate-500">Calls per day</p>
          <div aria-hidden="true" className="mt-3 flex h-20 items-end gap-1">
            {DAYS.map((d, i) => <span key={i} className="flex-1 rounded-t-sm bg-slate-300" style={{ height: `${(d / max) * 100}%` }} />)}
          </div>
        </div>

        {/* The chart that was asked for */}
        <div className={`rounded-2xl bg-white p-3.5 ring-1 transition duration-500 sm:col-span-3 lg:col-span-2 ${done ? "ring-coral/60" : "ring-slate-200"}`}>
          <p className="text-xs text-slate-500">{done ? "Fees promised by grade" : "New chart"}</p>
          <ul aria-hidden="true" className="mt-2 space-y-1.5">
            {GRADES.map(([g, v], i) => (
              <li key={g} className={`grid grid-cols-[4.5rem_1fr] items-center gap-2 ${i >= 4 ? "max-sm:hidden" : ""}`}>
                <span className="text-xs text-slate-600">{g}</span>
                <span className="h-3 overflow-hidden rounded-full bg-slate-100">
                  <span className={`block h-full rounded-full transition-[width] duration-700 ease-out ${i === 5 ? "bg-coral" : "bg-slate-400"}`} style={{ width: done ? `${v}%` : "0%", transitionDelay: `${i * 60}ms` }} />
                </span>
              </li>
            ))}
          </ul>
        </div>

        {/* The describe-a-chart box */}
        <div className="flex items-center gap-2.5 rounded-2xl bg-white p-2 pl-3.5 ring-1 ring-slate-200 sm:col-span-3">
          <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 text-coral-600" fill="currentColor" aria-hidden="true"><path d="M12 2l2.2 6.3L20 10l-5.8 1.7L12 18l-2.2-6.3L4 10l5.8-1.7z" /></svg>
          <p className="min-w-0 flex-1 truncate text-sm text-slate-900" aria-label={`Describe a chart: ${ASK}`}>
            {ASK.slice(0, n)}<span aria-hidden="true" className={`ml-px inline-block h-4 w-px translate-y-0.5 bg-slate-900 ${done ? "opacity-0" : ""}`} />
          </p>
          <span className={`shrink-0 rounded-xl px-3 py-1.5 text-xs font-medium transition-colors ${done ? "bg-slate-900 text-slate-50" : "bg-slate-100 text-slate-500"}`}>Add chart</span>
        </div>

        <div className="rounded-2xl bg-ink p-3.5 text-snow sm:col-span-3">
          <p className="font-mono text-[11px] uppercase tracking-wider text-[#A1A6FB]">Weekly insight</p>
          <p className="mt-1 text-sm leading-snug text-[#E4E7F1]">Promises are up 18% on Saturdays. Try moving retries to Saturday morning.</p>
        </div>
      </div>
    </div>
  );
}
