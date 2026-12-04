import Link from "next/link";
import { formatInr } from "@botbricks/core";
import { Logo, LogoMark } from "@/components/brand/Logo";
import ThemeToggle from "@/components/brand/ThemeToggle";
import CallDemo from "./CallDemo";
import Reveal from "./Reveal";

export interface PublicPack { slug: string; name: string; pricePaise: number; agents: number; users: number; concurrent: number; custom: boolean }

const NAV = [["#how", "How it works"], ["#features", "Features"], ["#use-cases", "Use cases"], ["#pricing", "Pricing"], ["#faq", "FAQ"]] as const;

const INDUSTRIES = ["Schools and colleges", "Coaching institutes", "Clinics and hospitals", "Real estate", "Banks and NBFCs", "Insurance", "E-commerce", "Automobile dealers", "Travel", "Recruitment", "Utilities", "Retail chains"];

const STEPS = [
  { n: "01", title: "Pick a ready-made agent", body: "Start from a template for your industry (admissions, reminders, feedback, collections) or describe the job in plain words." },
  { n: "02", title: "Add your contacts", body: "Upload an Excel or CSV sheet, or send contacts from your own software through the API." },
  { n: "03", title: "Your agent makes the calls", body: "It talks naturally in your customer's language, answers questions and records every answer as clean data." },
];

const FEATURES = [
  { title: "Speaks like your customers", body: "English, Hindi, Telugu, Kannada and Tamil, mixing languages mid-sentence the way people actually talk.", icon: "M4 5h16v10H8l-4 4V5zM8 9h8M8 12h5", big: true },
  { title: "Every answer becomes data", body: "Yes or no, dates, amounts, ratings, notes. Saved per call, ready to filter, export or sync.", icon: "M4 4h16v16H4zM4 9h16M9 9v11" },
  { title: "Dashboards that build themselves", body: "Pick a ready-made dashboard or let AI suggest charts from what your agent collects.", icon: "M4 20V10M10 20V4M16 20v-7M22 20H2" },
  { title: "Campaigns on autopilot", body: "Schedule calling windows, retries and voicemail rules. Pause or resume anytime.", icon: "M12 7v5l3 2M12 21a9 9 0 100-18 9 9 0 000 18z" },
  { title: "Safe by default", body: "Do-not-call lists, recording notices and an audit trail of every change.", icon: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z" },
  { title: "Teams and branches", body: "Give each branch its own data. Admins, managers and read-only viewers.", icon: "M16 11a4 4 0 10-8 0 4 4 0 008 0zM4 21a8 8 0 0116 0" },
  { title: "Plugs into your stack", body: "REST API, webhooks and scheduled email reports for the tools you already use.", icon: "M9 3v5M15 3v5M7 8h10v3a5 5 0 01-10 0V8zM12 16v5", big: true },
];

const USE_CASES = [
  { t: "Education", items: ["Admission enquiry follow-up", "Fee reminders", "Absence calls to parents", "PTM and event RSVPs"] },
  { t: "Healthcare", items: ["Appointment confirmations", "Post-visit check-ins", "Lab report ready alerts", "Feedback surveys"] },
  { t: "Real estate", items: ["Lead qualification", "Site visit booking", "Payment milestone reminders", "Possession updates"] },
  { t: "Finance", items: ["EMI and payment reminders", "KYC follow-ups", "Lead verification", "Renewal calls"] },
  { t: "Retail and e-commerce", items: ["Cash-on-delivery confirmation", "Abandoned cart calls", "Delivery feedback", "Win-back offers"] },
  { t: "Enterprise teams", items: ["Candidate screening", "Vendor follow-ups", "Field team check-ins", "Internal surveys"] },
];

const SOON = [
  { name: "WhatsApp agents", body: "Answer and follow up on WhatsApp, 24×7." },
  { name: "Google Business Profile agents", body: "Reply to reviews and keep your listing fresh." },
  { name: "AI workflows", body: "Chain agents and tools into automations." },
];

const FAQ = [
  ["Do I need any technical skills?", "No. If you can fill a spreadsheet, you can run an agent. Templates do most of the setup, and you can test-call yourself before going live."],
  ["Which languages can the agents speak?", "English, Hindi, Telugu, Kannada and Tamil today, including the mixed Hinglish-style speech most customers use."],
  ["How is calling billed?", "Your plan covers the platform for a year. Call time is billed per minute from a prepaid wallet that you top up whenever you like, so you only pay for calls actually made."],
  ["Will customers know they are talking to AI?", "Yes. Every call opens by saying it's an automated assistant and that the call may be recorded. Honest by design."],
  ["Can it connect to my software?", "Yes. Push contacts and pull results through the REST API, get webhooks when calls finish, or receive scheduled PDF reports by email."],
  ["Is my data safe?", "Each business's data is kept separate, branches can be restricted, and every admin action is logged. You choose how long recordings are kept."],
];

function Icon({ d, className = "h-5 w-5" }: { d: string; className?: string }) {
  return <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
}

export default function Landing({ packs }: { packs: PublicPack[] }) {
  const priced = packs.filter(p => !p.custom).sort((a, b) => a.pricePaise - b.pricePaise);
  const enterprise = packs.find(p => p.custom);
  const popular = priced[Math.min(1, priced.length - 1)]?.slug;

  return (
    <div className="overflow-x-clip bg-slate-50">
      <Reveal />
      <header className="sticky top-0 z-40 border-b border-slate-200/70 bg-slate-50/80 backdrop-blur-lg">
        <div className="mx-auto flex max-w-7xl items-center gap-6 px-5 py-3.5 sm:px-8">
          <Link href="/" aria-label="BotBricks home"><Logo /></Link>
          <nav aria-label="Sections" className="hidden flex-1 items-center justify-center gap-7 text-sm font-medium text-slate-600 md:flex">
            {NAV.map(([h, l]) => <a key={h} href={h} className="transition hover:text-slate-900">{l}</a>)}
          </nav>
          <div className="ml-auto flex items-center gap-2 md:ml-0">
            <ThemeToggle />
            <Link href="/login" className="hidden rounded-xl px-3 py-2 text-sm font-semibold text-slate-700 hover:text-slate-900 sm:block">Sign in</Link>
            <Link href="/signup" className="btn-primary">Start free</Link>
          </div>
        </div>
      </header>

      <main id="top">
        {/* Hero */}
        <section className="relative">
          <div aria-hidden="true" className="grid-bg pointer-events-none absolute inset-0 [mask-image:radial-gradient(ellipse_at_top,black_30%,transparent_70%)]" />
          <div aria-hidden="true" className="pointer-events-none absolute left-1/2 top-[-12rem] h-[32rem] w-[52rem] -translate-x-1/2 rounded-full bg-brand-300/30 blur-3xl" />
          <div className="relative mx-auto grid max-w-7xl items-center gap-14 [&>*]:min-w-0 px-5 pb-20 pt-14 sm:px-8 xl:grid-cols-[1.1fr_1fr] lg:pb-28 lg:pt-20">
            <div>
              <p className="inline-flex animate-fade-up items-center gap-2 rounded-full border border-brand-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-brand-800 shadow-soft">
                <span className="h-1.5 w-1.5 rounded-full bg-coral" />AI calling agents<span className="hidden sm:inline"> · English, हिन्दी, తెలుగు, ಕನ್ನಡ, தமிழ்</span><span className="sm:hidden"> · 5 Indian languages</span>
              </p>
              <h1 className="mt-6 animate-fade-up font-display text-[2.6rem] font-extrabold leading-[1.05] tracking-tight text-slate-900 [animation-delay:80ms] sm:text-6xl lg:text-[4.1rem]">
                AI agents that <span className="relative text-brand sm:whitespace-nowrap">call your customers<svg aria-hidden="true" viewBox="0 0 300 12" className="absolute -bottom-2 left-0 h-3 w-full text-coral" preserveAspectRatio="none"><path d="M2 9c60-6 140-8 296-4" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" /></svg></span> and get the work done.
              </h1>
              <p className="mt-7 max-w-xl animate-fade-up text-lg leading-relaxed text-slate-600 [animation-delay:160ms]">
                Reminders, follow-ups, bookings and surveys, handled by voice agents that speak your customer&apos;s language and write every answer into your results. Built for growing businesses, brick by brick.
              </p>
              <div className="mt-9 flex animate-fade-up flex-wrap gap-3 [animation-delay:240ms]">
                <Link href="/signup" className="btn-primary btn-lg group">Build your first agent <span aria-hidden="true" className="transition group-hover:translate-x-1">→</span></Link>
                <a href="#how" className="btn-secondary btn-lg">See how it works</a>
              </div>
              <ul className="mt-9 flex animate-fade-up flex-wrap gap-x-6 gap-y-2 text-sm text-slate-600 [animation-delay:320ms]">
                {["Live in an afternoon", "Pay per minute", "No code"].map(x => <li key={x} className="flex items-center gap-2"><Icon d="M5 12l4 4 10-10" className="h-4 w-4 text-green-600" />{x}</li>)}
              </ul>
            </div>
            <div className="animate-fade-up [animation-delay:200ms]"><CallDemo /></div>
          </div>
        </section>

        {/* Industries marquee */}
        <section aria-label="Industries" className="border-y border-slate-200 bg-white py-6">
          <p className="mb-4 text-center text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">One platform for every business that talks to customers</p>
          <div className="relative overflow-hidden [mask-image:linear-gradient(90deg,transparent,black_12%,black_88%,transparent)]">
            <ul className="flex w-max animate-marquee gap-3 hover:[animation-play-state:paused]">
              {[...INDUSTRIES, ...INDUSTRIES].map((x, i) => <li key={i} aria-hidden={i >= INDUSTRIES.length || undefined} className="whitespace-nowrap rounded-full border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-medium text-slate-700">{x}</li>)}
            </ul>
          </div>
        </section>

        {/* How it works */}
        <section id="how" className="mx-auto max-w-7xl scroll-mt-20 px-5 py-24 sm:px-8">
          <div className="mx-auto max-w-2xl text-center" data-reveal>
            <p className="eyebrow">How it works</p>
            <h2 className="mt-3 font-display text-4xl font-bold tracking-tight sm:text-5xl">Three bricks. One working agent.</h2>
            <p className="mt-4 text-lg text-slate-600">No scripts to code, no call centre to hire. Stack three simple steps and your agent is on the phone.</p>
          </div>
          <div className="relative mt-16">
          <div aria-hidden="true" className="absolute left-[16%] right-[16%] top-12 hidden h-px bg-gradient-to-r from-brand-200 via-coral-300 to-brand-200 lg:block" />
          <ol className="grid gap-6 lg:grid-cols-3">
            {STEPS.map((s, i) => (
              <li key={s.n} data-reveal style={{ ["--d" as string]: `${i * 120}ms` }} className="card card-hover relative text-center">
                <div className="mx-auto flex h-24 items-end justify-center gap-1.5" aria-hidden="true">
                  {Array.from({ length: i + 1 }, (_, r) => (
                    <div key={r} className="flex flex-col-reverse gap-1.5">{Array.from({ length: r + 1 }, (_, b) => <span key={b} className={`block h-5 w-10 rounded-md ${b === r && r === i ? "bg-coral" : "bg-brand"}`} />)}</div>
                  ))}
                </div>
                <p className="mt-5 font-display text-sm font-bold text-brand">{s.n}</p>
                <h3 className="mt-1 font-display text-xl font-semibold">{s.title}</h3>
                <p className="mt-2 text-slate-600">{s.body}</p>
              </li>
            ))}
          </ol>
          </div>
        </section>

        {/* Features bento */}
        <section id="features" className="scroll-mt-20 bg-white py-24">
          <div className="mx-auto max-w-7xl px-5 sm:px-8">
            <div className="max-w-2xl" data-reveal>
              <p className="eyebrow">Features</p>
              <h2 className="mt-3 font-display text-4xl font-bold tracking-tight sm:text-5xl">Everything a calling team does. Without the calling team.</h2>
            </div>
            <div className="mt-14 grid gap-5 md:grid-cols-3">
              {FEATURES.map((f, i) => (
                <article key={f.title} data-reveal style={{ ["--d" as string]: `${(i % 3) * 100}ms` }}
                  className={`group relative overflow-hidden rounded-3xl border border-slate-200 p-7 transition duration-300 hover:-translate-y-1 hover:shadow-lift ${f.big ? "bg-ink text-snow md:col-span-2" : "bg-slate-50"}`}>
                  {f.big && <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-[#4F46E5] opacity-40 blur-3xl transition group-hover:opacity-60" />}
                  <span className={`relative grid h-11 w-11 place-items-center rounded-xl ${f.big ? "bg-snow/10 text-[#FB8A76]" : "bg-white text-brand shadow-soft"}`}><Icon d={f.icon} /></span>
                  <h3 className="relative mt-5 font-display text-xl font-semibold">{f.title}</h3>
                  <p className={`relative mt-2 max-w-md ${f.big ? "text-[#C9CEDF]" : "text-slate-600"}`}>{f.body}</p>
                  {i === 0 && <div aria-hidden="true" className="relative mt-6 flex flex-wrap gap-2">{["Namaste", "నమస్కారం", "ನಮಸ್ಕಾರ", "வணக்கம்", "Hello"].map((w, j) => <span key={w} className="animate-float rounded-full border border-snow/15 bg-snow/5 px-3 py-1 text-sm" style={{ animationDelay: `${j * 400}ms` }}>{w}</span>)}</div>}
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Use cases */}
        <section id="use-cases" className="mx-auto max-w-7xl scroll-mt-20 px-5 py-24 sm:px-8">
          <div className="flex flex-wrap items-end justify-between gap-6" data-reveal>
            <div className="max-w-2xl">
              <p className="eyebrow">Use cases</p>
              <h2 className="mt-3 font-display text-4xl font-bold tracking-tight sm:text-5xl">Small shop or big enterprise, the calls look the same.</h2>
            </div>
            <Link href="/signup" className="btn-secondary">Find your template</Link>
          </div>
          <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {USE_CASES.map((u, i) => (
              <div key={u.t} data-reveal style={{ ["--d" as string]: `${(i % 3) * 90}ms` }} className="card card-hover">
                <h3 className="font-display text-lg font-semibold">{u.t}</h3>
                <ul className="mt-4 space-y-2.5">{u.items.map(x => <li key={x} className="flex items-start gap-2.5 text-slate-700"><span aria-hidden="true" className="mt-2 h-2 w-3 shrink-0 rounded-sm bg-brand-300" />{x}</li>)}</ul>
              </div>
            ))}
          </div>
        </section>

        {/* Pricing */}
        <section id="pricing" className="scroll-mt-20 border-y border-slate-200 bg-white py-24">
          <div className="mx-auto max-w-7xl px-5 sm:px-8">
            <div className="mx-auto max-w-2xl text-center" data-reveal>
              <p className="eyebrow">Pricing</p>
              <h2 className="mt-3 font-display text-4xl font-bold tracking-tight sm:text-5xl">Simple yearly plans. Pay per minute for calls.</h2>
              <p className="mt-4 text-lg text-slate-600">Choose how many agents and people you need. Call time comes out of a prepaid wallet, so there are no surprises.</p>
            </div>
            <div className={`mt-14 grid gap-5 ${priced.length + (enterprise ? 1 : 0) >= 4 ? "lg:grid-cols-4" : "lg:grid-cols-3"} sm:grid-cols-2`}>
              {priced.map((p, i) => {
                const hot = p.slug === popular;
                return (
                  <div key={p.slug} data-reveal style={{ ["--d" as string]: `${i * 90}ms` }}
                    className={`relative flex flex-col rounded-3xl border p-7 transition duration-300 hover:-translate-y-1 ${hot ? "border-brand bg-ink text-snow shadow-lift" : "border-slate-200 bg-slate-50 hover:shadow-lift"}`}>
                    {hot && <span className="absolute -top-3 left-7 rounded-full bg-coral px-3 py-1 text-xs font-bold text-snow">Most popular</span>}
                    <h3 className="font-display text-xl font-semibold">{p.name}</h3>
                    <p className="mt-4 flex items-baseline gap-1"><span className="font-display text-4xl font-extrabold tracking-tight">{formatInr(p.pricePaise).replace(/\.00$/, "")}</span><span className={hot ? "text-[#98A0B8]" : "text-slate-500"}>/year</span></p>
                    <p className={`mt-1 text-xs ${hot ? "text-[#98A0B8]" : "text-slate-500"}`}>+ GST · calls billed per minute</p>
                    <ul className={`mt-6 flex-1 space-y-3 text-sm ${hot ? "text-[#DDE1EC]" : "text-slate-700"}`}>
                      {[`${p.agents} active AI agent${p.agents === 1 ? "" : "s"}`, `${p.users} team members`, `${p.concurrent} calls at the same time`, "Dashboards, API and webhooks", "English + 4 Indian languages"].map(x =>
                        <li key={x} className="flex items-center gap-2.5"><Icon d="M5 12l4 4 10-10" className={`h-4 w-4 shrink-0 ${hot ? "text-[#FB8A76]" : "text-brand"}`} />{x}</li>)}
                    </ul>
                    <Link href={`/signup?plan=${p.slug}`} className={`btn mt-8 w-full ${hot ? "bg-snow text-ink hover:bg-[#EEF0FF]" : "btn-primary"}`}>Choose {p.name}</Link>
                  </div>
                );
              })}
              {enterprise && (
                <div data-reveal style={{ ["--d" as string]: `${priced.length * 90}ms` }} className="flex flex-col rounded-3xl border border-dashed border-slate-300 p-7">
                  <h3 className="font-display text-xl font-semibold">{enterprise.name}</h3>
                  <p className="mt-4 font-display text-4xl font-extrabold tracking-tight">Custom</p>
                  <p className="mt-1 text-xs text-slate-500">For large teams and high call volumes</p>
                  <ul className="mt-6 flex-1 space-y-3 text-sm text-slate-700">
                    {["Agents and seats as you need", "Higher calling limits", "Custom integrations", "Volume pricing on minutes"].map(x => <li key={x} className="flex items-center gap-2.5"><Icon d="M5 12l4 4 10-10" className="h-4 w-4 shrink-0 text-brand" />{x}</li>)}
                  </ul>
                  <Link href="/signup?plan=enterprise" className="btn-secondary mt-8 w-full">Talk to us</Link>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Coming soon */}
        <section className="mx-auto max-w-7xl px-5 py-24 sm:px-8">
          <div className="grid items-center gap-10 lg:grid-cols-[1fr_1.4fr]">
            <div data-reveal>
              <p className="eyebrow">On the roadmap</p>
              <h2 className="mt-3 font-display text-4xl font-bold tracking-tight">More bricks are coming.</h2>
              <p className="mt-4 text-lg text-slate-600">Calling agents are live today. One account will soon run all your automations.</p>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              {SOON.map((x, i) => (
                <div key={x.name} data-reveal style={{ ["--d" as string]: `${i * 100}ms` }} className="rounded-3xl border border-dashed border-slate-300 bg-white p-6">
                  <span className="badge-slate">Coming soon</span>
                  <h3 className="mt-4 font-display text-lg font-semibold">{x.name}</h3>
                  <p className="mt-1 text-sm text-slate-600">{x.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="scroll-mt-20 bg-white py-24">
          <div className="mx-auto max-w-3xl px-5 sm:px-8">
            <h2 className="text-center font-display text-4xl font-bold tracking-tight" data-reveal>Questions, answered</h2>
            <div className="mt-12 divide-y divide-slate-200 rounded-3xl border border-slate-200 bg-slate-50" data-reveal>
              {FAQ.map(([q, a]) => (
                <details key={q} className="group px-6 py-5">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-display text-lg font-semibold">{q}
                    <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white text-brand transition group-open:rotate-45">+</span></summary>
                  <p className="mt-3 text-slate-600">{a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* Final CTA */}
        <section className="px-5 py-24 sm:px-8">
          <div className="relative mx-auto max-w-6xl overflow-hidden rounded-[2rem] bg-ink px-8 py-16 text-center text-snow shadow-lift sm:py-20" data-reveal>
            <div aria-hidden="true" className="pointer-events-none absolute -left-20 -top-20 h-72 w-72 rounded-full bg-[#4F46E5] opacity-50 blur-3xl" />
            <div aria-hidden="true" className="pointer-events-none absolute -bottom-24 -right-10 h-72 w-72 rounded-full bg-[#F97361] opacity-30 blur-3xl" />
            <LogoMark className="relative mx-auto h-16 w-16" animated />
            <h2 className="relative mt-6 font-display text-4xl font-bold tracking-tight sm:text-5xl">Your first agent is a few clicks away.</h2>
            <p className="relative mx-auto mt-4 max-w-xl text-lg text-[#C9CEDF]">Sign up, pick a template, and test-call yourself today.</p>
            <div className="relative mt-9 flex flex-wrap justify-center gap-3">
              <Link href="/signup" className="btn btn-lg bg-snow text-ink hover:bg-[#EEF0FF]">Start free</Link>
              <a href="#pricing" className="btn btn-lg border border-snow/25 text-snow hover:bg-snow/10">See pricing</a>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-col gap-6 px-5 py-10 sm:flex-row sm:items-center sm:justify-between sm:px-8">
          <div><Logo /><p className="mt-2 text-sm text-slate-500">Build AI agents for your business, brick by brick.</p></div>
          <nav aria-label="Footer" className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-slate-600">
            <a href="#pricing" className="hover:text-slate-900">Pricing</a>
            <Link href="/login" className="hover:text-slate-900">Sign in</Link>
            <Link href="/legal/privacy" className="hover:text-slate-900">Privacy</Link>
            <Link href="/legal/terms" className="hover:text-slate-900">Terms</Link>
          </nav>
          <p className="text-sm text-slate-500">© {new Date().getFullYear()} BotBricks</p>
        </div>
      </footer>
    </div>
  );
}
