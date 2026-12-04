"use client";
import { useEffect, useState } from "react";

/**
 * Hero illustration: a live AI call. The transcript types itself out, the waveform moves while someone speaks,
 * and the answers land in the results sheet below as the call goes, which is the whole product in one picture.
 */
const SCRIPTS = [
  {
    who: "Parent of Aarav · Admission enquiry", lang: "Hindi + English",
    lines: [
      { ai: true, t: "Namaste! I'm calling from Sunrise School about Aarav's admission enquiry. Is this a good time?" },
      { ai: false, t: "Haan, boliye. We're looking at Class 3 for next year." },
      { ai: true, t: "Wonderful. Would you like to visit the campus this Saturday at 10 am?" },
      { ai: false, t: "Saturday works. Please book it." },
    ],
    fields: [["Interested", "Yes"], ["Grade", "Class 3"], ["Campus visit", "Sat, 10:00 am"], ["Outcome", "Visit booked"]],
  },
  {
    who: "Ravi Kumar · Payment reminder", lang: "Telugu + English",
    lines: [
      { ai: true, t: "Namaskaram Ravi garu, this is a reminder that ₹4,500 is due on the 10th." },
      { ai: false, t: "Avunu, I'll pay it by Friday." },
      { ai: true, t: "Thank you! I've noted Friday. You'll get a payment link on WhatsApp." },
      { ai: false, t: "Okay, thanks." },
    ],
    fields: [["Already paid", "No"], ["Promise to pay", "Fri, 14 Mar"], ["Sentiment", "Positive"], ["Outcome", "Promised to pay"]],
  },
] as const;

export default function CallDemo() {
  const [s, setS] = useState(0);
  const [step, setStep] = useState(0);
  const script = SCRIPTS[s] ?? SCRIPTS[0];
  const total = script.lines.length;

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setStep(total + 1); return; }
    const id = setTimeout(() => {
      if (step <= total) setStep(step + 1);
      else { setStep(0); setS((s + 1) % SCRIPTS.length); }
    }, step === 0 ? 700 : step > total ? 3200 : 1900);
    return () => clearTimeout(id);
  }, [step, s, total]);

  const shown = script.lines.slice(0, Math.min(step, total));
  const speakingAi = step > 0 && step <= total && script.lines[step - 1]?.ai;
  const filled = Math.round((Math.min(step, total) / total) * script.fields.length);

  return (
    <div className="relative mx-auto w-full max-w-md" aria-label="Example of an AI call and the results it records" role="img">
      <div aria-hidden="true" className="absolute -inset-6 -z-10 rounded-[2.5rem] bg-gradient-to-br from-brand-200/60 via-transparent to-coral-200/50 blur-2xl" />
      <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-lift">
        <div className="flex items-center gap-3">
          <span className="relative grid h-11 w-11 place-items-center rounded-full bg-brand text-snow">
            <span aria-hidden="true" className="absolute inset-0 animate-pulse-ring rounded-full bg-brand" />
            <svg viewBox="0 0 24 24" className="relative h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2" /></svg>
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-slate-900">{script.who}</p>
            <p className="text-xs text-slate-500">AI agent · {script.lang}</p>
          </div>
          <span className="badge-green"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-green-600" />Live</span>
        </div>

        <div aria-hidden="true" className="mt-4 flex h-10 items-center justify-center gap-1 rounded-xl bg-slate-50">
          {Array.from({ length: 28 }, (_, i) => (
            <span key={i} className={`w-1 rounded-full ${speakingAi ? "bg-brand" : "bg-coral"} ${step > 0 && step <= total ? "animate-wave" : "opacity-30"}`}
              style={{ height: `${30 + ((i * 37) % 60)}%`, animationDelay: `${(i % 7) * 90}ms` }} />
          ))}
        </div>

        <ul className="mt-4 flex h-[13.5rem] flex-col justify-end gap-2 overflow-hidden">
          {shown.map((l, i) => (
            <li key={`${s}-${i}`} className={`max-w-[85%] animate-fade-up rounded-2xl px-3.5 py-2 text-sm leading-snug ${l.ai ? "self-start rounded-bl-md bg-brand-50 text-brand-900" : "self-end rounded-br-md bg-slate-100 text-slate-800"}`}>{l.t}</li>
          ))}
        </ul>
      </div>

      <div className="relative -mt-3 ml-8 mr-[-1rem] rounded-2xl border border-slate-200 bg-white p-4 shadow-soft sm:ml-16">
        <p className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500"><span className="h-2 w-2 rounded-sm bg-coral" />Saved to results</p>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
          {script.fields.map(([k, v], i) => (
            <div key={`${s}-${k}`} className="min-w-0">
              <dt className="text-xs text-slate-500">{k}</dt>
              <dd className={`truncate font-semibold transition-all duration-500 ${i < filled ? "text-slate-900" : "translate-y-1 text-transparent"}`}>{i < filled ? v : "·"}{i < filled && <span className="sr-only">{v}</span>}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
