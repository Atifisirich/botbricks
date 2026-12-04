"use client";
import { useEffect, useState } from "react";
import { LogoMark } from "@/components/brand/Logo";

/**
 * The hero's picture: one call told start to finish, in five labelled steps, so a first-time visitor sees what an
 * agent actually does: it calls, it talks in the customer's language, it saves the answers, it updates the
 * dashboard and report, and (with Workflows, coming soon) it starts the next step on WhatsApp.
 * The lit step moves every 2.8 s; the button pauses it. Reduced motion holds every step lit.
 */
const STEPS = ["Calls", "Talks", "Saves", "Reports", "Follows up"] as const;

function Phone() {
  return <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2" /></svg>;
}

export default function HeroStory() {
  const [on, setOn] = useState(0);
  const [paused, setPaused] = useState(false);
  const [still, setStill] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const set = () => setStill(mq.matches);
    set(); mq.addEventListener("change", set);
    return () => mq.removeEventListener("change", set);
  }, []);
  useEffect(() => {
    if (still || paused) return;
    const t = setInterval(() => setOn(x => (x + 1) % STEPS.length), 2800);
    return () => clearInterval(t);
  }, [still, paused]);

  const lit = (i: number) => still || i === on;
  const row = (i: number) =>
    `${i === 1 ? "max-sm:hidden " : i === 3 ? "max-lg:hidden " : ""}relative grid grid-cols-[4.75rem_1fr] gap-x-3 rounded-2xl px-3 py-3 transition-[background-color,box-shadow] duration-500 sm:grid-cols-[6rem_1fr] sm:px-4 ${lit(i) ? "bg-white shadow-soft ring-1 ring-slate-200" : ""}`;
  const tag = (i: number) => (
    <p className="flex items-start gap-2 pt-0.5 font-mono text-[11px] uppercase leading-4 tracking-wider sm:text-xs">
      <span aria-hidden="true" className={`mt-[3px] h-2 w-2 shrink-0 rounded-full transition-colors duration-500 ${lit(i) ? "bg-coral" : "bg-slate-300"}`} />
      <span className={lit(i) ? "text-slate-900" : "text-slate-500"}>{STEPS[i]}</span>
    </p>
  );

  return (
    <div data-ui="app-frame" className="frame relative flex w-full flex-col overflow-hidden rounded-3xl border border-slate-200 bg-slate-100 shadow-[0_40px_80px_-40px_rgb(15_23_42/.35)]">
      {/* The agent this story belongs to */}
      <div className="flex items-center gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:px-5">
        <LogoMark className="h-7 w-7 shrink-0" />
        <p className="min-w-0 flex-1 truncate font-medium text-slate-900">EMI reminder agent</p>
        <span className="hidden rounded-full bg-coral-50 px-2.5 py-0.5 text-xs font-medium text-coral-700 sm:inline">Telugu + English</span>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-medium text-green-800"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-green-600" />Live</span>
        {!still && (
          <button type="button" onClick={() => setPaused(p => !p)} aria-pressed={paused}
            className="-my-2 -mr-2 grid h-11 w-11 shrink-0 place-items-center rounded-full text-slate-500 hover:text-slate-900">
            <span className="sr-only">{paused ? "Play the steps" : "Pause the steps"}</span>
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" aria-hidden="true">{paused ? <path d="M8 5v14l11-7z" /> : <path d="M7 5h3v14H7zM14 5h3v14h-3z" />}</svg>
          </button>
        )}
      </div>

      <ol className="flex flex-col gap-1 p-2 sm:gap-2 sm:p-3" aria-label="One call, start to finish">
        {/* 1. The call */}
        <li className={row(0)}>
          {tag(0)}
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-slate-900 text-slate-50"><Phone /></span>
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium leading-tight text-slate-900">Ravi Kumar</p>
              <p className="truncate font-mono text-xs text-slate-500">+91 98••• ••210 · 00:52</p>
            </div>
            <div aria-hidden="true" className="hidden h-6 w-24 items-center gap-[3px] sm:flex">
              {Array.from({ length: 16 }, (_, i) => <span key={i} className={`w-[3px] rounded-full bg-slate-700 ${lit(0) && !still ? "animate-wave" : ""}`} style={{ height: `${30 + ((i * 37) % 70)}%`, animationDelay: `${(i % 6) * 90}ms` }} />)}
            </div>
          </div>
        </li>

        {/* 2. The conversation, with what the reply means */}
        <li className={row(1)}>
          {tag(1)}
          <div className="min-w-0 space-y-1.5">
            <p className="w-fit max-w-[92%] rounded-2xl rounded-bl-md bg-slate-900 px-3 py-1.5 text-sm leading-snug text-slate-50">Ravi garu, your ₹4,500 EMI is due on the 10th. When can you pay?</p>
            <div className="ml-auto w-fit max-w-[92%] rounded-2xl rounded-br-md bg-slate-200/70 px-3 py-1.5 text-right">
              <p lang="te-Latn" className="text-sm leading-snug text-slate-900">Avunu, Friday ki pay chestanu.</p>
              <p className="text-xs text-slate-600">“Yes, I&apos;ll pay on Friday.”</p>
            </div>
          </div>
        </li>

        {/* 3. The answers it saved */}
        <li className={row(2)}>
          {tag(2)}
          <dl className="flex min-w-0 flex-wrap gap-1.5">
            {[["Will pay on", "Fri, 13 Dec"], ["Amount", "₹4,500"], ["Needs a call", "No"]].map(([k, v], i) => (
              <div key={k} className={`rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 ${i === 2 ? "max-sm:hidden" : ""}`}>
                <dt className="text-[11px] leading-4 text-slate-500">{k}</dt><dd className="text-sm font-medium text-slate-900">{v}</dd>
              </div>
            ))}
          </dl>
        </li>

        {/* 4. The dashboard and the report */}
        <li className={row(3)}>
          {tag(3)}
          <div className="flex min-w-0 items-center gap-4">
            <div className="min-w-0">
              <p className="text-xs text-slate-500">Promised this week</p>
              <p className="font-display text-xl font-medium leading-tight tracking-tight text-slate-900">₹2.4 lakh</p>
            </div>
            <div aria-hidden="true" className="flex h-9 w-20 shrink-0 items-end gap-1">
              {[3, 5, 4, 6, 8, 6, 9].map((b, i) => <span key={i} className={`flex-1 rounded-t-sm ${i === 6 ? "bg-coral" : "bg-slate-300"}`} style={{ height: `${b * 11}%` }} />)}
            </div>
            <p className="ml-auto hidden min-w-0 items-center gap-2 text-xs text-slate-600 sm:flex">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/icons/pdf2.svg" alt="" width={22} height={22} className="h-[22px] w-[22px] shrink-0" />
              <span className="truncate">Report at 7 pm</span>
            </p>
          </div>
        </li>

        {/* 5. The next step, run by a workflow */}
        <li className={row(4)}>
          {tag(4)}
          <div className="flex min-w-0 items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/icons/whatsapp.svg" alt="" width={32} height={32} className="h-8 w-8 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium leading-snug text-slate-900 sm:truncate">Payment link on WhatsApp</p>
              <p className="text-xs text-slate-500 sm:truncate"><span className="max-sm:hidden">Friday, 9:00 am</span><span className="sm:hidden">Workflows, coming soon</span></p>
            </div>
            <span className="hidden shrink-0 sm:inline rounded-full border border-slate-300 px-2 py-0.5 text-[11px] font-medium text-slate-600">Workflows · soon</span>
          </div>
        </li>
      </ol>

    </div>
  );
}
