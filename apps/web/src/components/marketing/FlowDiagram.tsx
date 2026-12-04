import { LogoMark } from "@/components/brand/Logo";

/** One input, the agent in the middle, three lanes out; pulses run along the lines (they rest under reduced motion). */
const W = 600, H = 400;
const IN = "M204 200 L252 200";
const OUTS = [
  { d: "M348 200 C 372 200, 372 78, 396 78", y: 78, title: "Results table", sub: "Export to Excel or CSV", icon: "xlsx" },
  { d: "M348 200 L396 200", y: 200, title: "Dashboard", sub: "Charts fill as calls end", icon: "chart" },
  { d: "M348 200 C 372 200, 372 322, 396 322", y: 322, title: "Email report", sub: "PDF to your team, daily", icon: "pdf" },
] as const;

const at = (x: number, y: number) => ({ left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%` });

function Node({ x, y, icon, title }: { x: number; y: number; icon: string; title: string; sub?: string }) {
  return (
    <div className="absolute flex w-[34%] -translate-x-1/2 -translate-y-1/2 items-center gap-2.5 rounded-2xl border border-slate-200 bg-white p-2.5 shadow-soft sm:p-3" style={at(x, y)}>
      {icon === "chart"
        ? <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-coral-50 text-coral-700"><svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 20V11M10 20V5M16 20v-7M21 20H3" /></svg></span>
        // eslint-disable-next-line @next/next/no-img-element
        : <img src={`/icons/${icon === "pdf" ? "pdf2" : "xlsx"}.svg`} alt="" width={36} height={36} className="h-9 w-9 shrink-0" />}
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium text-slate-900">{title}</span>
      </span>
    </div>
  );
}

export default function FlowDiagram() {
  return (
    <>
    {/* A phone reads the same flow top to bottom. */}
    <ol data-ui="diagram" className="space-y-2 sm:hidden" aria-label="How a campaign flows">
      <li className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3">{/* eslint-disable-next-line @next/next/no-img-element */}<img src="/icons/xlsx.svg" alt="" width={36} height={36} className="h-9 w-9" /><span><span className="block font-medium text-slate-900">contacts.xlsx</span><span className="block text-sm text-slate-500">Names, numbers, notes</span></span></li>
      <li className="flex items-center gap-3 rounded-2xl bg-ink p-3 text-snow"><LogoMark className="h-9 w-9" /><span><span className="block font-medium">Your agent calls each person</span><span className="block text-sm text-snow/70">In their language</span></span></li>
      {OUTS.map(o => <li key={o.y} className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3">{o.icon === "chart" ? <span className="grid h-9 w-9 place-items-center rounded-xl bg-coral-50 text-coral-700"><svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 20V11M10 20V5M16 20v-7M21 20H3" /></svg></span> : /* eslint-disable-next-line @next/next/no-img-element */ <img src={`/icons/${o.icon === "pdf" ? "pdf2" : "xlsx"}.svg`} alt="" width={36} height={36} className="h-9 w-9" />}<span><span className="block font-medium text-slate-900">{o.title}</span><span className="block text-sm text-slate-500">{o.sub}</span></span></li>)}
    </ol>
    <div data-ui="diagram" className="relative hidden aspect-[3/2] w-full sm:block" role="img" aria-label="Your contact sheet goes in; the agent calls each person; answers come out as a results table, a dashboard and an email report.">
      <svg viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 h-full w-full" aria-hidden="true">
        <g fill="none" stroke="rgb(var(--slate-300))" strokeWidth="1.5" strokeDasharray="4 6">
          <path d={IN} />{OUTS.map(o => <path key={o.y} d={o.d} />)}
        </g>
        <circle className="pulse fill-coral" r="5" style={{ offsetPath: `path('${IN}')`, ["--dur" as string]: "2.6s" }} />
        {OUTS.map((o, i) => <circle key={o.y} className="pulse fill-slate-900" r="4.5" style={{ offsetPath: `path('${o.d}')`, ["--dur" as string]: "2.6s", ["--delay" as string]: `${1.1 + i * 0.25}s` }} />)}
      </svg>

      <Node x={102} y={200} icon="xlsx" title="contacts.xlsx" sub="Names, numbers, notes" />

      <div className="absolute -translate-x-1/2 -translate-y-1/2" style={at(300, 200)}>
        <span aria-hidden="true" className="absolute inset-0 animate-pulse-ring rounded-full bg-coral/40" />
        <div className="relative grid aspect-square w-[clamp(84px,17vw,124px)] place-items-center rounded-full bg-ink text-center shadow-lift ring-1 ring-snow/15">
          <span>
            <LogoMark className="mx-auto h-9 w-9" />
            <span className="mt-1 block text-xs font-medium text-snow/80">Your agent</span>
          </span>
        </div>
      </div>

      {OUTS.map(o => <Node key={o.y} x={498} y={o.y} icon={o.icon} title={o.title} sub={o.sub} />)}
    </div>
    </>
  );
}
