import type { ReactNode } from "react";
import Link from "next/link";
import Script from "next/script";
import { COMPANY } from "@botbricks/config";
import { formatInr } from "@botbricks/core";
import { Logo, LogoMark } from "@/components/brand/Logo";
import ThemeToggle from "@/components/brand/ThemeToggle";
import VoiceToData from "./VoiceToData";
import { MobileMenu } from "./Moments";

/*
  Kind: software (AI agents for businesses: calling live; WhatsApp, Google Business Profile and workflows as the catalogue says).
  Deal: the client's palette (ink #0F172A, mist, white; coral only for what a customer said; indigo only for links and focus),
  Funnel Display / Funnel Sans, split hero with one signature animation (a spoken sentence turning into data),
  pinned-chapters for the campaign steps, counter-rolls on the yearly price, the brick as the page's one motif.
  Six screens: hero, how a campaign runs, where the answers go, the channels, pricing, questions; then the close.
*/

export interface PublicPack { slug: string; name: string; pricePaise: number; agents: number; users: number; concurrent: number; custom: boolean }
export interface PublicProduct { slug: string; launched: boolean }

const MAIN = "Create your workspace";
const NAV = [["#how", "How it works"], ["#answers", "Answers"], ["#channels", "Channels"], ["#pricing", "Pricing"], ["#faq", "Questions"]] as const;

const TOOLS = ["Calling hours and retries", "Do-not-call checks", "Excel and CSV import", "Results to Excel", "PDF reports by email", "API and webhooks", "Branches and roles", "Audit log"];

const FAQ = [
  ["Do I need any technical skills?", "No. Our team builds your agent, you hear a test call and approve it, then you upload a sheet and start."],
  ["Will customers know they are talking to AI?", "If they ask, always. The agent never claims to be human, and says honestly that it is an AI assistant whenever someone asks. Each business decides whether the opening line says so too."],
  ["How is calling billed?", "Your plan covers the platform for a year. Call time is billed per minute from a prepaid wallet you top up when you like."],
  ["Can it connect to my software?", "Yes. Send contacts in and get results out through the API, a webhook when each call ends, or scheduled reports by email."],
] as const;

function Arrow({ size = "h-8 w-8" }: { size?: string }) {
  return <span aria-hidden="true" className={`arr ${size}`}><svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg></span>;
}

function MainButton({ big = false, full = false }: { big?: boolean; full?: boolean }) {
  return (
    <Link href="/signup" className={`mk-btn mk-btn-main ${big ? "h-14 pl-6 pr-2.5 text-lg sm:h-16 sm:pl-7 sm:pr-3 sm:text-xl" : "h-11 pl-5 pr-1.5 text-[0.95rem]"} ${full ? "w-full justify-between" : ""}`}>
      {MAIN}<Arrow size={big ? "h-11 w-11" : "h-8 w-8"} />
    </Link>
  );
}

const Phone = ({ className = "h-5 w-5" }: { className?: string }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2" /></svg>
);

export default function Landing({ packs, products = [] }: { packs: PublicPack[]; products?: PublicProduct[] }) {
  const priced = packs.filter(p => !p.custom).sort((a, b) => a.pricePaise - b.pricePaise);
  const enterprise = packs.find(p => p.custom);
  const cheapest = priced[0], top = priced[priced.length - 1];
  const rupees = (paise: number) => formatInr(paise).replace(/\.00$/, "");
  const live = (slug: string) => products.find(p => p.slug === slug)?.launched ?? slug === "calling";

  return (
    <div className="mk overflow-x-clip bg-slate-50 text-slate-900">
      <header className="nav fixed inset-x-0 top-0 z-50 h-[72px] border-b border-slate-200 bg-slate-50">
        <div className="wrap flex h-full items-center gap-4">
          <a href="#top" aria-label="BotBricks, back to top" className="shrink-0"><Logo /></a>
          <nav aria-label="Sections" className="hidden flex-1 items-center justify-center gap-8 xl:flex">
            {NAV.map(([h, l]) => <a key={h} href={h} className="mk-link text-[0.95rem] text-slate-600 hover:text-slate-900">{l}</a>)}
          </nav>
          <div className="ml-auto flex items-center gap-2 xl:ml-0">
            <ThemeToggle />
            <Link href="/login" className="mk-link hidden px-2 text-[0.95rem] text-slate-700 hover:text-slate-900 lg:inline">Sign in</Link>
            <span className="hidden sm:inline-flex"><MainButton /></span>
            <MobileMenu links={NAV} cta={<MainButton big full />} />
          </div>
        </div>
      </header>

      <main id="top">
        {/* 1. Hero: the promise left; a customer's sentence becoming data right */}
        <section aria-labelledby="hero-title" className="hero-ground relative min-h-[100svh] pb-6 pt-[96px] sm:pb-10 sm:pt-[120px] lg:h-[100svh] lg:min-h-[700px]">
          <div className="wrap relative z-[1] h-full">
            <div className="hero-text grid h-full content-center items-start gap-5 [&>*]:min-w-0 lg:grid-cols-12 lg:gap-6" data-enter>
              <div className="lg:col-span-5" style={{ ["--i" as string]: 0 }}>
                <h1 id="hero-title" className="font-display text-[40px] leading-[1.02] tracking-[-0.04em] text-slate-900 sm:text-[56px]">AI calling agents that bring back every answer</h1>
                <p className="mt-4 max-w-[40ch] text-lg leading-7 text-slate-600 sm:mt-6">Your agent calls in Hindi, Telugu, Tamil, Kannada, Urdu or English. What each customer says comes back to you as data.</p>
                <div className="mt-5 sm:mt-9"><MainButton big /></div>
                <p className="mt-4 text-sm text-slate-600">Plans from {cheapest ? rupees(cheapest.pricePaise) : "₹30,000"} a year plus GST. <a href="#pricing" className="mk-link text-slate-900">See pricing</a></p>
              </div>
              <div className="lg:col-span-6 lg:col-start-7" style={{ ["--i" as string]: 1 }}>
                <VoiceToData />
              </div>
            </div>
          </div>
        </section>

        {/* 2. How a campaign runs: the section holds while three steps play (pinned-chapters) */}
        <section id="how" data-moment="pinned-chapters" aria-labelledby="how-title" className="pc-section" style={{ ["--h" as string]: 2 }}>
          <div className="wrap mo-pc__grid">
            <div className="mo-pc__text">
              <h2 id="how-title" className="h2 text-slate-900">Watch a calling campaign run</h2>
              <ol className="mo-pc__steps">
                <li className="mo-pc__step">
                  <h3>We build your agent</h3>
                  <p>Tell us what the calls should achieve, for admissions, reminders, collections or feedback. Nothing is called until you approve it.</p>
                  <figure className="mo-pc__visual mo-pc__visual--lit"><StepAgent /></figure>
                </li>
                <li className="mo-pc__step">
                  <h3>Upload your contact sheet</h3>
                  <p>Drop in an Excel or CSV file. Numbers on the do-not-call list are skipped before anyone is called.</p>
                  <figure className="mo-pc__visual mo-pc__visual--lit"><StepSheet /></figure>
                </li>
                <li className="mo-pc__step">
                  <h3>Your agent calls, the answers arrive</h3>
                  <p>Calls go out inside the hours you set. Each row fills with what the customer said the moment the call ends.</p>
                  <figure className="mo-pc__visual mo-pc__visual--lit"><StepCalls /></figure>
                </li>
              </ol>
            </div>
            <div className="mo-pc__visuals frame" />
          </div>
        </section>

        {/* 3. Where the answers go: rows become a chart; a chart asked for in plain words; the tools, quietly */}
        <section id="answers" aria-labelledby="answers-title" className="screen">
          <div className="wrap grid items-start gap-6 [&>*]:min-w-0 lg:grid-cols-12 lg:gap-6">
            <div className="lg:col-span-5">
              <h2 id="answers-title" className="h2 text-slate-900">Your agent&apos;s answers, already sorted</h2>
              <p className="lead mt-4">Every answer lands in a results table, and the table draws its own dashboard. Ask for any other chart in plain words.</p>
              <ul className="mt-6 grid grid-cols-2 gap-x-6 border-t sm:grid-cols-4 lg:grid-cols-2 border-slate-200 text-[0.95rem] text-slate-700" aria-label="Tools included">
                {TOOLS.map(t => <li key={t} className="border-b border-slate-200 py-3">{t}</li>)}
              </ul>
            </div>
            <div className="lg:col-span-6 lg:col-start-7"><Answers /></div>
          </div>
        </section>

        {/* 4. The channels: one agent, built once, stacked into every brick that is live */}
        <section id="channels" aria-labelledby="channels-title" className="screen phone-2">
          <div className="wrap">
            <div className="grid items-start gap-5 lg:grid-cols-12 lg:gap-6">
              <h2 id="channels-title" className="h2 text-slate-900 lg:col-span-6 lg:!max-w-none">One agent, more ways to reach your customers</h2>
              <p className="lead lg:col-span-6 lg:col-start-7 lg:!max-w-none">We build your agent once: what it asks, what it knows and what it saves. It works on every channel you switch on.</p>
            </div>
            <div className="bricks-wall mt-10 grid gap-3 sm:grid-cols-2 sm:gap-6">
              <Brick n={0} span="brick-main" name="Calling Agents" live={live("calling")} line="Outbound campaigns, inbound calls and one-off calls." icon={<span className="grid h-10 w-10 place-items-center rounded-xl bg-snow/10"><Phone /></span>}>
                <ul className="mt-8 space-y-2 text-[0.95rem]" aria-label="Recent calls">
                  {[["Ravi Kumar", "Telugu", "Friday, ₹4,500"], ["Priya Sharma", "Hindi", "Sat, 10:00"], ["Meena R.", "Tamil", "Tomorrow, 12:00"], ["Arjun Rao", "Kannada", "5 of 5"], ["Asha Patel", "English", "Monday, ₹3,200"], ["Imran Khan", "Urdu", "Already paid"]].map(([n, l, a]) => (
                    <li key={n} className="flex items-center justify-between gap-4 rounded-xl bg-snow/[.06] px-3.5 py-2.5">
                      <span className="min-w-0">{n}<span className="text-[#B9C0D4] max-sm:hidden"> in {l}</span></span>
                      <span className="shrink-0 font-medium text-[#FDA594]">{a}</span>
                    </li>
                  ))}
                </ul>
              </Brick>
              <div className="grid gap-3 sm:grid-rows-3 sm:gap-6">
              <Brick n={1} span="" name="WhatsApp Agents" live={live("whatsapp")} line="Answers questions and sends reminders on WhatsApp." icon={<Img src="/icons/whatsapp.svg" />} />
              <Brick n={2} span="" name="Google Business Profile Agents" live={live("gbp")} line="Drafts review replies for your approval." icon={<Img src="/icons/google-icon.svg" />} />
              <Brick n={3} span="" name="AI Workflows" live={live("workflows")} line="When a call ends a certain way, the next step runs by itself." icon={<span className="grid h-10 w-10 place-items-center rounded-xl bg-slate-100 text-slate-900"><svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="3" width="6" height="6" rx="1.5" /><rect x="15" y="15" width="6" height="6" rx="1.5" /><path d="M9 6h4a2 2 0 012 2v7" /></svg></span>} />
              </div>
            </div>
          </div>
        </section>

        {/* 5. Pricing: the figures roll once; the plans come from the catalogue */}
        <section aria-labelledby="pricing-title" id="pricing" className="screen screen-tab2 screen-lg2">
          <div className="wrap">
            <div className="grid items-start gap-5 lg:grid-cols-12 lg:gap-6">
              <h2 id="pricing-title" className="h2 text-slate-900 lg:col-span-6 lg:!max-w-none">Plans by the year, calls by the minute</h2>
              <p className="lead lg:col-span-6 lg:col-start-7 lg:!max-w-none">The plan sets your agents, seats and calls at once. Call time comes from a prepaid wallet you top up when you like.</p>
            </div>
            {cheapest && top ? (
              <>
                <dl data-moment="counter-rolls" className="tt-hide mt-10 hidden grid-cols-1 gap-6 sm:grid sm:grid-cols-3">
                  <div><dt className="sr-only">Lowest price</dt><dd className="font-display text-[clamp(2.2rem,4vw,2.9rem)] leading-none tracking-tight text-slate-900"><span data-count>{rupees(cheapest.pricePaise)}</span></dd><dd className="mt-2 text-sm text-slate-600">a year for the {cheapest.name} plan, plus GST</dd></div>
                  <div><dt className="sr-only">Languages</dt><dd className="font-display text-[clamp(2.2rem,4vw,2.9rem)] leading-none tracking-tight text-slate-900"><span data-count>6</span></dd><dd className="mt-2 text-sm text-slate-600">languages on every plan</dd></div>
                  <div><dt className="sr-only">Calls at once</dt><dd className="font-display text-[clamp(2.2rem,4vw,2.9rem)] leading-none tracking-tight text-slate-900"><span data-count>{top.concurrent}</span></dd><dd className="mt-2 text-sm text-slate-600">calls at the same time on {top.name}</dd></div>
                </dl>
                <div className={`mt-8 grid gap-4 sm:grid-cols-2 sm:gap-6 ${priced.length + (enterprise ? 1 : 0) >= 4 ? "xl:grid-cols-4" : "xl:grid-cols-3"}`}>
                  {priced.map(p => (
                    <Plan key={p.slug} name={p.name} price={rupees(p.pricePaise)} unit="a year, plus GST" href={`/signup?plan=${p.slug}`} cta={`Choose ${p.name}`}
                      facts={[`${p.agents} active agent${p.agents === 1 ? "" : "s"}`, `${p.users} team member${p.users === 1 ? "" : "s"}`, `${p.concurrent} call${p.concurrent === 1 ? "" : "s"} at once`]} />
                  ))}
                  {enterprise && <Plan name={enterprise.name} price="Custom" unit="for large teams" href="/signup?plan=enterprise" cta="Talk to us"
                    facts={["Agents and seats as you need", "Higher calling limits", "Volume pricing on minutes"]} />}
                </div>
              </>
            ) : <p className="mt-10 text-slate-600">Plans are shown once you sign in.</p>}
          </div>
        </section>

        {/* 6. Questions, beside a test call to your own phone */}
        <section aria-labelledby="faq-title" id="faq" className="screen">
          <div className="wrap grid items-start gap-10 lg:grid-cols-12 lg:gap-6">
            <div className="lg:col-span-5">
              <h2 id="faq-title" className="h2 text-slate-900">Questions about BotBricks</h2>
              <p className="lead mt-5">Still unsure? Test-call your own phone first. Nothing goes out until you start a campaign.</p>
              <div data-ui="test-call" className="panel mt-10 max-w-md rounded-[20px] bg-white p-5 ring-1 ring-slate-200">
                <div className="flex items-center gap-3">
                  <LogoMark className="h-9 w-9 shrink-0" />
                  <div className="min-w-0"><p className="font-medium text-slate-900">Test call</p><p className="text-sm text-slate-500">Admissions follow-up agent</p></div>
                </div>
                <div className="mt-4 flex items-center gap-2 rounded-xl bg-slate-100 px-3 py-2.5">
                  <span className="text-sm text-slate-500">Your number</span>
                  <span className="ml-auto font-mono text-sm text-slate-900">+91 98••• ••210</span>
                </div>
                <p className="mt-3 flex items-center gap-2 text-sm text-slate-600"><span className="h-2 w-2 rounded-full bg-green-600" />Ringing your phone. Only you hear this call.</p>
              </div>
            </div>
            <div className="lg:col-span-6 lg:col-start-7">
              {FAQ.map(([q, a], i) => (
                <details key={q} open={i === 0} className="group border-b border-slate-200 first:border-t">
                  <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-6 py-6 font-display text-[1.4rem] tracking-tight text-slate-900">
                    {q}
                    <span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-full ring-1 ring-slate-300 text-slate-700"><span className="faq-plus">+</span></span>
                  </summary>
                  <p className="-mt-1 pb-7 pr-14 text-[1.05rem] leading-relaxed text-slate-600">{a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
      </main>

      <Script type="module" src="/assets/moments/moments.js" strategy="afterInteractive" />

      <footer id="contact" className="closing closing-ground relative min-h-[100svh] overflow-hidden bg-ink pb-12 pt-[96px] text-snow sm:pb-[72px] sm:pt-[120px] lg:h-[100svh]">
        <div className="wrap relative z-[1] flex min-h-[calc(100svh-144px)] flex-col sm:min-h-[calc(100svh-192px)] lg:h-full lg:min-h-0">
          <div className="flex flex-1 flex-col">
            <div className="grid items-start gap-8 lg:grid-cols-12 lg:gap-6">
              <div className="lg:col-span-6">
                <h2 className="h2 text-snow">Put your first agent on the phone</h2>
                <p className="mt-5 max-w-[52ch] text-lg text-[#C9CEDF]">Tell us what you need. We build it, you hear a test call, and it starts once you approve.</p>
              </div>
              <div className="lg:col-span-6 lg:col-start-7"><Link href="/signup" className="mk-btn h-14 shrink-0 bg-snow pl-7 pr-3 text-lg text-ink sm:h-16 sm:text-xl">
                {MAIN}<span aria-hidden="true" className="arr h-11 w-11 bg-[#F97361] text-ink"><svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg></span>
              </Link></div>
            </div>
            <p aria-hidden="true" className="mt-auto flex select-none items-end gap-[1.5vw] pt-8 font-display text-[clamp(64px,17.2vw,236px)] font-medium leading-[.8] tracking-[-0.06em] text-snow">
              <span>Bot<span className="text-[#A1A6FB]">Bricks</span></span>
              <LogoMark className="mb-[1.2vw] h-[0.72em] w-[0.72em] shrink-0" />
            </p>
          </div>
          <div className="mt-10 flex flex-col gap-6 border-t border-snow/15 pt-6 text-sm text-[#B9C0D4] md:flex-row md:items-center md:justify-between">
            <nav aria-label="Footer" className="flex flex-wrap gap-x-6 gap-y-3">
              {NAV.map(([h, l]) => <a key={h} href={h} className="mk-link py-1 hover:text-snow">{l}</a>)}
              <Link href="/login" className="mk-link py-1 hover:text-snow">Sign in</Link>
              <Link href="/legal/privacy" className="mk-link py-1 hover:text-snow">Privacy</Link>
              <Link href="/legal/terms" className="mk-link py-1 hover:text-snow">Terms</Link>
              <Link href="/legal/refunds" className="mk-link py-1 hover:text-snow">Refunds</Link>
              <Link href="/contact" className="mk-link py-1 hover:text-snow">Contact us</Link>
            </nav>
            <p>© {new Date().getFullYear()} BotBricks, a unit of {COMPANY.legalName}. Product names and logos belong to their owners.</p>
          </div>
        </div>
      </footer>
    </div>
  );
}

function Img({ src }: { src: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" width={40} height={40} className="h-10 w-10 shrink-0" />;
}

/** A channel as a brick: solid ink when it is live, an outline while it is coming. The agent settles into each brick in turn. */
function Brick({ n, span, name, line, icon, live, children }: { n: number; span: string; name: string; line: string; icon: ReactNode; live: boolean; children?: ReactNode }) {
  return (
    <article data-ui={children ? "call-log" : undefined} className={`brick ${span} ${live ? "brick-live bg-ink text-snow" : "brick-soon text-slate-900"}`} style={{ ["--n" as string]: n }}>
      <div className="flex items-start justify-between gap-4">
        {icon}
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${live ? "bg-[#22C55E]/15 text-[#86EFAC]" : "bg-amber-100 text-amber-800"}`}>{live ? "Live" : "Coming soon"}</span>
      </div>
      {children}
      <div className="mt-auto pt-4">
        <h3 className="font-display text-xl leading-tight tracking-tight sm:text-2xl">{name}</h3>
        <p className={`mt-1.5 text-[0.95rem] leading-snug ${live ? "text-[#C9CEDF]" : "text-slate-600"}`}>{line}</p>
      </div>
      <span aria-hidden="true" className="brick-agent"><LogoMark className="h-5 w-5" />EMI reminder agent</span>
    </article>
  );
}

function Plan({ name, price, unit, facts, href, cta }: { name: string; price: string; unit: string; facts: string[]; href: string; cta: string }) {
  return (
    <div className="card flex flex-col rounded-[20px] border-0 bg-white p-4 shadow-none sm:p-5 ring-1 ring-slate-200">
      <h3 className="font-display text-xl tracking-tight text-slate-900">{name}</h3>
      <p className="mt-4 font-display text-[1.75rem] leading-none tracking-tight text-slate-900 sm:text-[2.1rem]">{price}</p>
      <p className="mt-2 text-sm text-slate-500">{unit}</p>
      <ul className="mt-4 flex-1 space-y-2 text-[0.95rem] text-slate-700 sm:mt-5">
        {facts.map(f => <li key={f} className="flex gap-2.5"><span aria-hidden="true" className="mt-[0.6em] h-1.5 w-3 shrink-0 rounded-sm bg-slate-900" />{f}</li>)}
      </ul>
      <Link href={href} className="mk-btn mk-btn-line mt-5 h-11 w-full text-[0.95rem] sm:mt-6">{cta}</Link>
    </div>
  );
}

/* ---------- Step pictures for the pinned steps: drawn windows, CSS loops only (moment.js moves these nodes) ---------- */

function Win({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="win">
      <div className="win-bar"><LogoMark className="h-[1.3em] w-[1.3em]" /><span>{title}</span></div>
      <div className="win-body">{children}</div>
    </div>
  );
}

function StepAgent() {
  const T = [["Admissions follow-up", "Visits booked, grades"], ["EMI reminder", "Payment dates, amounts"], ["Clinic appointments", "Confirms and reschedules"], ["Service feedback", "Ratings and complaints"]];
  return (
    <Win title="New agent">
      <div className="sa-grid">
        {T.map(([t, s], i) => <div key={t} className={`sa-tile ${i === 1 ? "sa-pick" : ""}`}><b>{t}</b><span>{s}</span></div>)}
      </div>
      <div className="sa-qs">
        {["Already paid?", "When will you pay?", "How much?", "Needs a call back?"].map((q, i) => <span key={q} style={{ ["--k" as string]: i }}>{q}</span>)}
      </div>
    </Win>
  );
}

function StepSheet() {
  const R = [["Ravi Kumar", "+91 98••• ••210"], ["Asha Patel", "+91 99••• ••457"], ["Imran Khan", "+91 90••• ••183"], ["Lakshmi N.", "+91 90••• ••644"], ["Deepak Joshi", "+91 93••• ••518"]];
  return (
    <Win title="Contacts">
      <div className="ss-drop">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icons/xlsx.svg" alt="" width={28} height={28} className="ss-file" />
        <span>customers-june.xlsx</span>
      </div>
      <ul className="ss-rows">
        {R.map(([n, p], i) => (
          <li key={n} className={i === 3 ? "ss-dnc" : ""} style={{ ["--k" as string]: i }}>
            <span>{n}</span><span className="ss-ph">{p}</span>{i === 3 && <em>Do not call</em>}
          </li>
        ))}
      </ul>
    </Win>
  );
}

function StepCalls() {
  const R = [["Ravi Kumar", "Friday", "₹4,500"], ["Asha Patel", "Monday", "₹3,200"], ["Imran Khan", "Paid", "₹0"], ["Deepak Joshi", "Friday", "₹6,000"]];
  return (
    <Win title="EMI reminder results">
      <div className="sc-head"><span>Name</span><span>Status</span><span>Will pay</span><span>Amount</span></div>
      <ul className="sc-rows">
        {R.map(([n, d, a], i) => (
          <li key={n} style={{ ["--k" as string]: i }}>
            <span>{n}</span>
            <span className="sc-st"><i className="sc-ring">Ringing</i><i className="sc-done">Answered</i></span>
            <span className="sc-ans">{d}</span><span className="sc-ans">{a}</span>
          </li>
        ))}
      </ul>
    </Win>
  );
}

/* ---------- The answers picture: the results table folds into its chart, then a chart is asked for in words ---------- */

function Answers() {
  const rows = [["Ravi Kumar", "Friday"], ["Asha Patel", "Monday"], ["Deepak Joshi", "Friday"], ["Sana Mirza", "Saturday"], ["Vikram S.", "Friday"]];
  const days = [["Mon", 3], ["Tue", 2], ["Wed", 4], ["Thu", 3], ["Fri", 9], ["Sat", 6]] as const;
  const branches = [["Pune", 82], ["Nagpur", 64], ["Nashik", 47]] as const;
  return (
    <div data-ui="app-frame" className="frame ans overflow-hidden rounded-[28px] bg-white p-5 ring-1 ring-slate-200 sm:p-6 lg:p-7">
      <div className="flex items-center justify-between gap-3">
        <p className="font-medium text-slate-900">EMI reminders</p>
        <p className="text-sm text-slate-500">Last 7 days</p>
      </div>
      <div className="ans-stage mt-5">
        <ul className="ans-table" aria-hidden="true">
          {rows.map(([n, d], i) => <li key={n} style={{ ["--k" as string]: i }}><span>{n}</span><span className="text-coral-700">{d}</span></li>)}
        </ul>
        <div className="ans-chart" role="img" aria-label="Chart of payment promises by day: Friday is highest">
          <p className="text-sm text-slate-500">Promised to pay, by day</p>
          <div className="ans-bars">
            {days.map(([d, v], i) => (
              <div key={d} className="ans-col"><span className="ans-bar" style={{ height: `${(v / 9) * 100}%`, ["--k" as string]: i }} /><span className="ans-day">{d}</span></div>
            ))}
          </div>
        </div>
      </div>
      <div className="ans-ask mt-4">
        <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 text-slate-900" fill="currentColor" aria-hidden="true"><path d="M12 2l2.2 6.3L20 10l-5.8 1.7L12 18l-2.2-6.3L4 10l5.8-1.7z" /></svg>
        <span className="ans-type">Promises by branch this month</span>
      </div>
      <ul className="ans-branch mt-3" aria-label="Promises by branch">
        {branches.map(([b, v], i) => (
          <li key={b} style={{ ["--k" as string]: i }}><span className="w-16 shrink-0 text-sm text-slate-600">{b}</span><span className="ans-track"><span className="ans-fill" style={{ width: `${v}%` }} /></span></li>
        ))}
      </ul>
    </div>
  );
}
