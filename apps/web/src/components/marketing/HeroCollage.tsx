"use client";
import { useEffect, useRef, useState } from "react";
import { LogoMark } from "@/components/brand/Logo";

/**
 * The hero's middle column: the product at work, one business at a time. Each set is one call and what it leaves
 * behind (the live call, the conversation, the answers, the dashboard, the file or system it lands in).
 * Sets crossfade every 2.8 s; the disc pauses it. A phone and reduced motion hold the first set.
 */
type Line = { ai: boolean; t: string };
type Set = {
  name: string; role: string; lang: string; time: string;
  lines: Line[]; answers: [string, string][]; outcome: string;
  chart: { title: string; value: string; bars: number[] };
  out: { icon: "xlsx" | "pdf" | "hook"; title: string; sub: string };
};

const SETS: Set[] = [
  {
    name: "Priya Sharma", role: "Parent · Admissions follow-up", lang: "हिन्दी + English", time: "01:24",
    lines: [
      { ai: true, t: "Namaste Priya ji, Sunrise School se bol rahi hoon. Aarav ke admission ke liye call kiya hai." },
      { ai: false, t: "Haan, Class 3 ke liye dekh rahe hain." },
      { ai: true, t: "Saturday 10 baje campus visit book kar doon?" },
      { ai: false, t: "Haan, kar dijiye." },
    ],
    answers: [["Interested", "Yes"], ["Grade", "Class 3"], ["Visit", "Sat, 10:00"], ["Sibling in school", "No"]], outcome: "Visit booked",
    chart: { title: "Visits booked this week", value: "38", bars: [4, 6, 5, 8, 7, 3, 5] },
    out: { icon: "xlsx", title: "Admissions results.xlsx", sub: "Row 214 added · just now" },
  },
  {
    name: "Ravi Kumar", role: "Customer · EMI reminder", lang: "తెలుగు + English", time: "00:52",
    lines: [
      { ai: true, t: "Namaskaram Ravi garu, ₹4,500 EMI 10th na due undi." },
      { ai: false, t: "Avunu, Friday ki pay chestanu." },
      { ai: true, t: "Thank you! Friday ani note chesanu." },
      { ai: false, t: "Okay, thanks." },
    ],
    answers: [["Already paid", "No"], ["Will pay on", "Fri, 13 Dec"], ["Amount", "₹4,500"], ["Needs a call", "No"]], outcome: "Promised to pay",
    chart: { title: "Promised this week", value: "₹2.4 lakh", bars: [3, 5, 4, 6, 8, 6, 7] },
    out: { icon: "pdf", title: "Daily collections report.pdf", sub: "Emailed to 3 people · 7:00 pm" },
  },
  {
    name: "Meena R.", role: "Patient · Appointment check", lang: "தமிழ் + English", time: "01:05",
    lines: [
      { ai: true, t: "Vanakkam Meena, naalai kaalai 11 manikku Dr. Anand appointment irukku." },
      { ai: false, t: "12 manikku maatha mudiyuma?" },
      { ai: true, t: "Sari, 12 manikku maathiyachu." },
      { ai: false, t: "Nandri!" },
    ],
    answers: [["Coming", "Yes"], ["New time", "Thu, 12:00"], ["Doctor", "Dr. Anand"], ["First visit", "No"]], outcome: "Rescheduled",
    chart: { title: "Confirmed today", value: "41", bars: [6, 7, 5, 8, 6, 7, 8] },
    out: { icon: "hook", title: "Sent to your clinic software", sub: "Webhook delivered · 200 OK" },
  },
];

const PIECE = "cl-piece ly-piece overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-soft";

function OutIcon({ kind }: { kind: Set["out"]["icon"] }) {
  if (kind === "hook") return (
    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700">
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 16.98h-5.99c-1.1 0-1.95.94-2.48 1.9A4 4 0 0 1 2 17c.01-.7.2-1.4.57-2" /><path d="m6 17 3.13-5.78c.53-.97.1-2.18-.5-3.1a4 4 0 1 1 6.89-4.06" /><path d="m12 6 3.13 5.73C15.66 12.7 16.9 13 18 13a4 4 0 0 1 0 8" /></svg>
    </span>
  );
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={kind === "xlsx" ? "/icons/xlsx.svg" : "/icons/pdf2.svg"} alt="" width={36} height={36} className="h-9 w-9 shrink-0" />;
}

function SetView({ s, live }: { s: Set; live: boolean }) {
  const max = Math.max(...s.chart.bars);
  return (
    <>
      {/* The live call */}
      <div className={`${PIECE} p-4`} style={{ ["--l" as string]: "0%", ["--t" as string]: "0%", ["--w" as string]: "58%", ["--h" as string]: "24%" }}>
        <div className="flex items-center gap-3">
          <span className="relative grid h-10 w-10 shrink-0 place-items-center rounded-full bg-slate-900 text-slate-50">
            {live && <span aria-hidden="true" className="absolute inset-0 animate-pulse-ring rounded-full bg-coral/50" />}
            <svg viewBox="0 0 24 24" className="relative h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2" /></svg>
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-base font-medium leading-tight text-slate-900 xl:text-lg">Calling {s.name}</p>
            <p className="truncate text-sm text-slate-500">{s.role}</p>
          </div>
          <span className="font-mono text-sm text-slate-500">{s.time}</span>
        </div>
        <div className="mt-3 flex items-center gap-3">
          <span className="rounded-full bg-coral-50 px-2.5 py-1 text-xs font-medium text-coral-700">{s.lang}</span>
          <div aria-hidden="true" className="flex h-7 flex-1 items-center gap-[3px]">
            {Array.from({ length: 30 }, (_, i) => (
              <span key={i} className={`w-[3px] origin-center rounded-full bg-slate-800 ${live ? "animate-wave" : ""}`}
                style={{ height: `${28 + ((i * 37) % 70)}%`, animationDelay: `${(i % 7) * 90}ms`, opacity: 0.35 + ((i * 13) % 50) / 100 }} />
            ))}
          </div>
        </div>
      </div>

      {/* The answers it pulled out */}
      <div className={`${PIECE} p-4 max-sm:hidden`} style={{ ["--l" as string]: "62%", ["--t" as string]: "0%", ["--w" as string]: "38%", ["--h" as string]: "50%" }}>
        <p className="text-sm font-medium text-slate-500">Answers saved</p>
        <dl className="mt-3 space-y-2.5">
          {s.answers.map(([k, v]) => (
            <div key={k} className="flex items-baseline justify-between gap-2 border-b border-slate-100 pb-2">
              <dt className="truncate text-[0.95rem] text-slate-500">{k}</dt><dd className="shrink-0 text-[0.95rem] font-medium text-slate-900">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-green-100 px-3 py-1 text-sm font-medium text-green-800"><span className="h-1.5 w-1.5 rounded-full bg-green-600" />{s.outcome}</p>
      </div>

      {/* The conversation */}
      <div className={`${PIECE} p-4`} style={{ ["--l" as string]: "0%", ["--t" as string]: "28%", ["--w" as string]: "58%", ["--h" as string]: "46%" }}>
        <ul className="flex h-full flex-col justify-center gap-2.5">
          {s.lines.map((l, i) => (
            <li key={i} className={`${i === 0 ? "max-xl:hidden [@media(max-height:860px)]:hidden " : i === 1 ? "max-sm:hidden " : ""}max-w-[88%] rounded-2xl px-3.5 py-2 text-[0.95rem] leading-snug ${l.ai ? "self-start rounded-bl-md bg-slate-900 text-slate-50" : "self-end rounded-br-md bg-slate-100 text-slate-800"}`}>{l.t}</li>
          ))}
        </ul>
      </div>

      {/* The dashboard it feeds */}
      <div className={`${PIECE} hidden p-4 sm:flex sm:flex-col`} style={{ ["--l" as string]: "62%", ["--t" as string]: "54%", ["--w" as string]: "34%", ["--h" as string]: "42%" }}>
        <p className="text-sm text-slate-500">{s.chart.title}</p>
        <p className="mt-0.5 font-display text-2xl font-medium tracking-tight text-slate-900">{s.chart.value}</p>
        <div aria-hidden="true" className="mt-auto flex h-[45%] items-end gap-1.5 pt-3">
          {s.chart.bars.map((b, i) => <span key={i} className={`flex-1 rounded-t-md ${i === s.chart.bars.length - 1 ? "bg-coral" : "bg-slate-200"}`} style={{ height: `${(b / max) * 100}%` }} />)}
        </div>
        <div aria-hidden="true" className="mt-1.5 flex gap-1.5 font-mono text-[10px] text-slate-400">{["M", "T", "W", "T", "F", "S", "S"].map((d, i) => <span key={i} className="flex-1 text-center">{d}</span>)}</div>
      </div>

      {/* Where it lands */}
      <div className={`${PIECE} flex items-center gap-3 p-4`} style={{ ["--l" as string]: "0%", ["--t" as string]: "78%", ["--w" as string]: "58%", ["--h" as string]: "18%" }}>
        <OutIcon kind={s.out.icon} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium text-slate-900">{s.out.title}</p>
          <p className="truncate text-sm text-slate-500">{s.out.sub}</p>
        </div>
        <LogoMark className="hidden h-7 w-7 shrink-0 lg:block" />
      </div>
    </>
  );
}

export default function HeroCollage() {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const [still, setStill] = useState(true);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce), (max-width: 639px)");
    const set = () => setStill(mq.matches);
    set(); mq.addEventListener("change", set);
    return () => mq.removeEventListener("change", set);
  }, []);

  const start = () => { if (timer.current) clearInterval(timer.current); timer.current = setInterval(() => setI(x => (x + 1) % SETS.length), 2800); };
  useEffect(() => {
    if (still || paused) { if (timer.current) clearInterval(timer.current); if (still) setI(0); return; }
    start();
    return () => { if (timer.current) clearInterval(timer.current); };
  }, [still, paused]);

  return (
    <div data-ui="collage" className="ly-collage relative h-full" role="group" aria-roledescription="carousel" aria-label="What one call leaves behind, for three kinds of business"
      onMouseEnter={() => { if (!still && !paused) start(); }}>
      {SETS.map((s, n) => (
        <div key={s.name} aria-hidden={n !== i} className={`cl-set flex flex-col gap-3 sm:absolute sm:inset-0 sm:block ${n === i ? "relative opacity-100" : "pointer-events-none absolute inset-0 opacity-0"} ${n !== 0 ? "max-sm:hidden" : ""}`}>
          <SetView s={s} live={n === i && !still} />
        </div>
      ))}
      {!still && (
        <button type="button" onClick={() => setPaused(p => !p)} aria-label={paused ? "Play the examples" : "Pause the examples"} aria-pressed={paused}
          className="absolute bottom-[4%] right-[4%] z-10 grid h-11 w-11 translate-x-1/2 translate-y-1/2 place-items-center rounded-full border border-slate-200 bg-white text-slate-900 shadow-soft transition hover:-translate-y-[calc(50%+2px)] hover:border-slate-400">
          {paused
            ? <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
            : <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" aria-hidden="true"><path d="M7 5h3v14H7zM14 5h3v14h-3z" /></svg>}
        </button>
      )}
      <div aria-hidden="true" className="absolute -bottom-7 left-0 hidden gap-1.5 sm:flex">
        {SETS.map((s, n) => <span key={s.name} className={`h-1 rounded-full transition-all duration-500 ${n === i ? "w-8 bg-slate-900" : "w-3 bg-slate-300"}`} />)}
      </div>
    </div>
  );
}
