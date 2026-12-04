"use client";
import { useState } from "react";
import { LogoMark } from "@/components/brand/Logo";

/** The product, big: one campaign's calls beside the open call (its recording, its transcript, the answers it saved). */
type Call = {
  name: string; phone: string; status: string; tone: "green" | "amber" | "slate" | "red"; dur: string; lang: string;
  lines?: { ai: boolean; t: string }[]; answers?: [string, string][]; summary?: string;
};

const CALLS: Call[] = [
  { name: "Priya Sharma", phone: "+91 98••• ••210", status: "Visit booked", tone: "green", dur: "3:12", lang: "Hindi + English",
    lines: [
      { ai: true, t: "Namaste Priya ji, this is the admissions assistant from Sunrise School. This call may be recorded. Is now a good time?" },
      { ai: false, t: "Haan ji, boliye." },
      { ai: true, t: "You enquired about admission for Aarav. Which class are you looking at?" },
      { ai: false, t: "Class 3, next academic year." },
      { ai: true, t: "Would you like to visit the campus? Saturday at 10 or 11:30 is open." },
      { ai: false, t: "10 baje theek hai." },
    ],
    answers: [["Interested", "Yes"], ["Grade", "Class 3"], ["Campus visit", "Sat 14 Dec, 10:00"], ["Sibling in school", "No"], ["Callback needed", "No"]],
    summary: "Parent keen on Class 3 for next year; campus visit booked for Saturday 10 am." },
  { name: "Rahul Verma", phone: "+91 99••• ••457", status: "Call back later", tone: "amber", dur: "1:48", lang: "English",
    lines: [
      { ai: true, t: "Hello Rahul, this is the admissions assistant from Sunrise School. This call may be recorded. Is now a good time?" },
      { ai: false, t: "I'm driving, can you call me in the evening?" },
      { ai: true, t: "Of course. Shall I call you at 7 pm today?" },
      { ai: false, t: "Yes, 7 is fine." },
    ],
    answers: [["Interested", "Not asked"], ["Grade", "—"], ["Campus visit", "—"], ["Sibling in school", "—"], ["Callback needed", "Today, 7:00 pm"]],
    summary: "Busy driving; asked for a call back at 7 pm. Retry scheduled." },
  { name: "Fatima Khan", phone: "+91 90••• ••183", status: "Not interested", tone: "slate", dur: "0:58", lang: "Urdu + English",
    lines: [
      { ai: true, t: "Adaab Fatima ji, Sunrise School se baat kar rahe hain. This call may be recorded." },
      { ai: false, t: "Humne doosre school mein admission le liya hai, shukriya." },
      { ai: true, t: "Mubarak ho! I'll update our records. Have a good day." },
    ],
    answers: [["Interested", "No"], ["Grade", "Class 1"], ["Campus visit", "—"], ["Sibling in school", "No"], ["Callback needed", "No"]],
    summary: "Already admitted elsewhere. Marked not interested; no further calls." },
  { name: "Anil Reddy", phone: "+91 97••• ••062", status: "No answer", tone: "slate", dur: "—", lang: "Telugu + English",
    summary: "No answer after 6 rings. Second try scheduled for 4:30 pm." },
  { name: "Sneha Iyer", phone: "+91 98••• ••774", status: "Visit booked", tone: "green", dur: "2:41", lang: "Tamil + English",
    lines: [
      { ai: true, t: "Vanakkam Sneha, this is the admissions assistant from Sunrise School. This call may be recorded." },
      { ai: false, t: "Yes, we filled the form for Class 5." },
      { ai: true, t: "Would Saturday 11:30 suit you for a campus visit?" },
      { ai: false, t: "Sari, 11:30 okay." },
    ],
    answers: [["Interested", "Yes"], ["Grade", "Class 5"], ["Campus visit", "Sat 14 Dec, 11:30"], ["Sibling in school", "Yes"], ["Callback needed", "No"]],
    summary: "Interested in Class 5, sibling already studying here; visit booked for 11:30." },
  { name: "Kavya N.", phone: "+91 96••• ••309", status: "Voicemail", tone: "slate", dur: "0:21", lang: "Kannada + English",
    summary: "Reached voicemail; left a short message with the school's number." },
  { name: "Deepak Joshi", phone: "+91 93••• ••518", status: "Busy", tone: "red", dur: "—", lang: "Hindi + English",
    summary: "Line busy. Retry scheduled in 2 hours." },
];

const TONE = { green: "bg-green-100 text-green-800", amber: "bg-amber-100 text-amber-800", slate: "bg-slate-100 text-slate-700", red: "bg-red-100 text-red-800" } as const;

export default function AppFrame() {
  const [open, setOpen] = useState(0);
  const c = CALLS[open] ?? CALLS[0]!;
  return (
    <div data-ui="app-frame" className="frame overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-[0_40px_80px_-40px_rgb(15_23_42/.35)]">
      {/* The app's own top bar */}
      <div className="flex items-center gap-3 border-b border-slate-200 px-4 py-3 sm:px-5">
        <LogoMark className="h-7 w-7 shrink-0" />
        <p className="min-w-0 truncate text-sm text-slate-500">Results <span aria-hidden="true">/</span> <span className="font-medium text-slate-900">Admissions follow-up</span></p>
        <span className="hidden items-center gap-1.5 rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-medium text-green-800 sm:inline-flex"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-green-600" />Running</span>
        <span className="ml-auto hidden items-center gap-2 rounded-full border border-slate-200 px-3 py-1.5 text-sm text-slate-700 md:inline-flex">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icons/xlsx.svg" alt="" width={18} height={18} className="h-[18px] w-[18px]" />Export to Excel
        </span>
      </div>

      <div className="grid md:h-[24rem] md:grid-cols-12">
        {/* Calls */}
        <ul className="border-b border-slate-200 md:col-span-4 md:overflow-y-auto md:border-b-0 md:border-r" aria-label="Calls in this campaign">
          {CALLS.map((x, n) => (
            <li key={x.name} className={n >= 4 ? "max-md:hidden" : undefined}>
              <button type="button" onClick={() => setOpen(n)} aria-pressed={n === open}
                className={`flex min-h-[44px] w-full items-center gap-3 px-4 py-3 text-left transition sm:px-5 ${n === open ? "bg-slate-100" : "hover:bg-slate-50"}`}>
                <span aria-hidden="true" className={`grid h-9 w-9 shrink-0 place-items-center rounded-full text-sm font-medium ${n === open ? "bg-slate-900 text-slate-50" : "bg-slate-100 text-slate-700"}`}>{x.name.slice(0, 1)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[0.95rem] font-medium text-slate-900">{x.name}</span>
                  <span className="block truncate font-mono text-xs text-slate-500">{x.phone}</span>
                </span>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${TONE[x.tone]}`}>{x.status}</span>
              </button>
            </li>
          ))}
        </ul>

        {/* The open call */}
        <div className="flex min-h-0 flex-col md:col-span-8">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-slate-200 px-4 py-4 sm:px-6">
            <p className="font-display text-xl font-medium tracking-tight text-slate-900">{c.name}</p>
            <p className="font-mono text-sm text-slate-500">{c.dur === "—" ? "Not connected" : c.dur}</p>
            <p className="text-sm text-slate-500">{c.lang}</p>
          </div>
          {c.lines ? (
            <div className="grid min-h-0 flex-1 lg:grid-cols-12">
              <div className="min-h-0 overflow-y-auto px-4 py-4 sm:px-6 lg:col-span-7">
                <div aria-hidden="true" className="flex items-center gap-3 rounded-full bg-slate-100 px-3 py-2">
                  <span className="grid h-7 w-7 place-items-center rounded-full bg-slate-900 text-slate-50"><svg viewBox="0 0 24 24" className="h-3 w-3" fill="currentColor"><path d="M8 5v14l11-7z" /></svg></span>
                  <span className="flex h-5 flex-1 items-center gap-[2px]">{Array.from({ length: 48 }, (_, i) => <span key={i} className={`w-[2px] rounded-full ${i < 17 ? "bg-coral" : "bg-slate-300"}`} style={{ height: `${25 + ((i * 41) % 75)}%` }} />)}</span>
                  <span className="font-mono text-xs text-slate-500">{c.dur}</span>
                </div>
                <ul className="mt-4 space-y-2.5">
                  {c.lines.map((l, i) => (
                    <li key={i} className={`flex ${l.ai ? "justify-start" : "justify-end"}`}>
                      <p className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm leading-snug ${l.ai ? "rounded-bl-md bg-slate-900 text-slate-50" : "rounded-br-md bg-slate-100 text-slate-800"}`}>{l.t}</p>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="min-h-0 overflow-y-auto border-t border-slate-200 px-4 py-4 sm:px-6 lg:col-span-5 lg:border-l lg:border-t-0">
                <p className="text-sm font-medium text-slate-500">Answers saved</p>
                <dl className="mt-1">
                  {c.answers!.map(([k, v]) => (
                    <div key={k} className="flex items-baseline justify-between gap-3 border-b border-slate-100 py-2">
                      <dt className="text-sm text-slate-500">{k}</dt><dd className="text-right text-sm font-medium text-slate-900">{v}</dd>
                    </div>
                  ))}
                </dl>
                <p className="mt-4 text-sm font-medium text-slate-500">Summary</p>
                <p className="mt-1 text-sm leading-relaxed text-slate-700">{c.summary}</p>
              </div>
            </div>
          ) : (
            <div className="px-4 py-10 sm:px-6">
              <p className="max-w-md text-slate-700">{c.summary}</p>
              <p className="mt-2 text-sm text-slate-500">Retries follow the calling window and limits you set on the campaign.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
