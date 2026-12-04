"use client";
import { useEffect, useRef, useState } from "react";

/**
 * The hero's one idea: a customer's spoken sentence turns into data.
 * Timeline per language (choreograph: lead = the sentence, support = the fields, decoration = the ring):
 *   0 ms     ring: the call connects (rings fade out, 1.2 s loop while ringing)
 *   800 ms   speak: words rise in as a wave, gaps shrinking 110 → 50 ms, 420 ms each, strong ease-out
 *   +150 ms  the meaning in English fades in under the sentence
 *   2400 ms  mark: the words that carry data turn coral (200 ms)
 *   2700 ms  fly: each marked phrase lifts out of the sentence and lands on its field
 *            (FLIP with WAAPI, 700 ms, cubic-bezier(0.77, 0, 0.175, 1), fields 140 ms apart);
 *            the field value settles in as the phrase dissolves on landing
 *   5900 ms  out: the stage blurs 2 px and fades (250 ms), the next language starts
 * Reduced motion: the finished frame of each language, switched only with the language buttons.
 */
type Field = { label: string; value: string; from: number[] };
type Line = { lang: string; code: string; who: string; words: string[]; meaning: string; fields: Field[] };

const LINES: Line[] = [
  { lang: "Telugu", code: "te", who: "Ravi Kumar, EMI reminder", words: ["అవును,", "శుక్రవారం", "₹4,500", "కడతాను."], meaning: "Yes, I'll pay the ₹4,500 on Friday.",
    fields: [{ label: "Will pay on", value: "Friday", from: [1] }, { label: "Amount", value: "₹4,500", from: [2] }] },
  { lang: "Hindi", code: "hi", who: "Priya Sharma, school admissions", words: ["हाँ,", "शनिवार", "10 बजे", "कैंपस", "आ", "जाएंगे।"], meaning: "Yes, we'll come to the campus on Saturday at 10.",
    fields: [{ label: "Interested", value: "Yes", from: [0] }, { label: "Campus visit", value: "Sat, 10:00", from: [1, 2] }] },
  { lang: "Tamil", code: "ta", who: "Meena R., clinic appointment", words: ["சரி,", "நாளை", "12 மணிக்கு", "வருகிறேன்."], meaning: "Okay, I'll come tomorrow at 12.",
    fields: [{ label: "Coming", value: "Yes", from: [3] }, { label: "New time", value: "Tomorrow, 12:00", from: [1, 2] }] },
  { lang: "Kannada", code: "kn", who: "Arjun Rao, service feedback", words: ["ಸೇವೆ", "ತುಂಬಾ", "ಚೆನ್ನಾಗಿತ್ತು,", "ಐದು ಸ್ಟಾರ್", "ಕೊಡ್ತೀನಿ."], meaning: "The service was very good, I'll give five stars.",
    fields: [{ label: "Happy", value: "Yes", from: [2] }, { label: "Rating", value: "5 of 5", from: [3] }] },
];

const GAPS = [0, 110, 90, 80, 70, 60, 50];
const delayOf = (i: number) => GAPS.slice(0, i + 1).reduce((a, b) => a + b, 0);
const EASE_MOVE = "cubic-bezier(0.77, 0, 0.175, 1)";
type Phase = "ring" | "speak" | "mark" | "fly" | "hold" | "out";

export default function VoiceToData() {
  const [idx, setIdx] = useState(0);
  const [phase, setPhase] = useState<Phase>("hold");
  const [landed, setLanded] = useState<boolean[]>([true, true]);
  const [reduced, setReduced] = useState(true);
  const [paused, setPaused] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const words = useRef<(HTMLSpanElement | null)[]>([]);
  const slots = useRef<(HTMLSpanElement | null)[]>([]);
  const line = LINES[idx] ?? LINES[0]!;

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const set = () => setReduced(mq.matches);
    set(); mq.addEventListener("change", set);
    return () => mq.removeEventListener("change", set);
  }, []);

  useEffect(() => {
    if (reduced) { setPhase("hold"); setLanded(line.fields.map(() => true)); return; }
    const timers: ReturnType<typeof setTimeout>[] = [];
    const clones: HTMLElement[] = [];
    const at = (ms: number, fn: () => void) => timers.push(setTimeout(fn, ms));
    setPhase("ring"); setLanded(line.fields.map(() => false));
    const spoken = 800 + delayOf(line.words.length - 1) + 420;
    at(800, () => setPhase("speak"));
    at(Math.max(2400, spoken + 300), () => setPhase("mark"));
    const flyAt = Math.max(2700, spoken + 600);
    at(flyAt, () => {
      setPhase("fly");
      const box = stage.current?.getBoundingClientRect();
      if (!box) return;
      line.fields.forEach((f, n) => {
        const first = words.current[f.from[0]!], slot = slots.current[n];
        if (!first || !slot) return;
        const a = first.getBoundingClientRect(), b = slot.getBoundingClientRect();
        const c = document.createElement("span");
        c.textContent = f.from.map(k => line.words[k]).join(" ").replace(/[,।.]$/, "");
        c.setAttribute("aria-hidden", "true");
        c.lang = line.code;
        c.className = "vd-clone";
        c.style.left = `${a.left - box.left}px`; c.style.top = `${a.top - box.top}px`;
        stage.current!.append(c); clones.push(c);
        const s = Math.min(1, b.height / a.height);
        const anim = c.animate([
          { transform: "translate(0, 0) scale(1)", opacity: 1 },
          { transform: `translate(${b.left - a.left}px, ${b.top - a.top}px) scale(${s})`, opacity: 1, offset: 0.82 },
          { transform: `translate(${b.left - a.left}px, ${b.top - a.top}px) scale(${s})`, opacity: 0 },
        ], { duration: 700, delay: n * 140, easing: EASE_MOVE, fill: "forwards" });
        at(n * 140 + 560, () => setLanded(l => l.map((v, k) => (k === n ? true : v))));
        anim.onfinish = () => c.remove();
      });
    });
    at(flyAt + 700 + 140 * line.fields.length + 400, () => setPhase("hold"));
    if (!paused) {
      at(5900 + Math.max(0, flyAt - 2700), () => setPhase("out"));
      at(6150 + Math.max(0, flyAt - 2700), () => { setPhase("ring"); setIdx(i => (i + 1) % LINES.length); });
    }
    return () => { timers.forEach(clearTimeout); clones.forEach(c => c.remove()); };
  }, [idx, reduced, paused, line]);

  const shown = phase !== "ring";
  const marked = phase === "mark" || phase === "fly" || phase === "hold" || phase === "out";
  const dataWords = new Set(line.fields.flatMap(f => f.from));

  return (
    <div className="w-full">
      <div data-ui="app-frame" className="frame relative overflow-hidden rounded-[28px] bg-white p-4 shadow-[0_1px_0_rgb(15_23_42/.04),0_40px_80px_-48px_rgb(15_23_42/.45)] ring-1 ring-slate-200 sm:p-7">
        <div ref={stage} className={`vd-stage relative ${phase === "out" ? "is-out" : ""}`}>
          {/* The call */}
          <div className="flex items-center gap-3.5">
            <span className="relative grid h-11 w-11 shrink-0 place-items-center rounded-full bg-ink text-snow">
              {phase === "ring" && <><span aria-hidden="true" className="vd-ring" /><span aria-hidden="true" className="vd-ring" style={{ animationDelay: "400ms" }} /></>}
              <svg viewBox="0 0 24 24" className="relative h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2" /></svg>
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium text-slate-900">{line.who}</p>
              <p className="text-sm text-slate-500">{phase === "ring" ? "Calling" : marked ? "Answers saved" : `Speaking ${line.lang}`}</p>
            </div>
            <span aria-hidden="true" className={`flex h-6 items-center gap-[3px] ${phase === "speak" ? "is-live" : ""}`}>
              {[40, 75, 55, 90, 60, 80, 45].map((h, i) => <span key={i} className="vd-bar" style={{ height: `${h}%`, animationDelay: `${i * 70}ms` }} />)}
            </span>
          </div>

          {/* What the customer said */}
          <p lang={line.code} aria-label={`${line.lang}: ${line.words.join(" ")}`} className="relative mt-4 min-h-[2.5em] font-display text-[26px] leading-[1.3] text-slate-900 sm:mt-8 sm:text-[34px]">
            {phase === "ring" && <span aria-hidden="true" className="vd-wait"><span /><span /></span>}
            {line.words.map((w, i) => (
              <span key={`${idx}-${i}`} ref={el => { words.current[i] = el; }} aria-hidden="true"
                className={`vd-word ${shown ? "is-in" : ""} ${marked && dataWords.has(i) ? "is-data" : ""}`}
                style={{ transitionDelay: shown && !marked ? `${delayOf(i)}ms` : "0ms" }}>{w}{" "}</span>
            ))}
          </p>
          <p className={`vd-meaning mt-2 text-[0.95rem] text-slate-500 ${shown ? "is-in" : ""}`} style={{ transitionDelay: shown && !marked ? `${delayOf(line.words.length - 1) + 150}ms` : "0ms" }}>
            {line.meaning}
          </p>

          {/* Where it lands */}
          <dl className="mt-4 border-t border-slate-200 pt-4 sm:mt-8">
            {line.fields.map((f, n) => (
              <div key={`${idx}-${f.label}`} className="flex items-baseline justify-between gap-4 py-1.5">
                <dt className="text-slate-600">{f.label}</dt>
                <dd className="relative text-right">
                  <span aria-hidden="true" className={`vd-slot ${landed[n] ? "is-filled" : ""}`} />
                  <span ref={el => { slots.current[n] = el; }} className={`vd-value font-display text-xl font-medium text-coral-700 sm:text-[22px] ${landed[n] ? "is-in" : ""}`}>{f.value}</span>
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2 max-sm:hidden">
        {LINES.map((l, i) => (
          <button key={l.lang} type="button" aria-pressed={i === idx} onClick={() => setIdx(i)}
            className={`vd-pill h-10 rounded-full px-4 text-[0.95rem] ${i === idx ? "bg-slate-900 text-slate-50" : "text-slate-600 ring-1 ring-slate-300"}`}>{l.lang}</button>
        ))}
        {!reduced && (
          <button type="button" aria-pressed={paused} onClick={() => setPaused(p => !p)} className="vd-pill ml-auto h-10 rounded-full px-4 text-[0.95rem] text-slate-600 ring-1 ring-slate-300">
            {paused ? "Play" : "Pause"}
          </button>
        )}
      </div>
    </div>
  );
}
