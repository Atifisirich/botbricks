import type { ReactNode } from "react";
import Link from "next/link";
import { formatInr } from "@botbricks/core";
import { Logo, LogoMark } from "@/components/brand/Logo";
import ThemeToggle from "@/components/brand/ThemeToggle";
import AppFrame from "./AppFrame";
import FlowDiagram from "./FlowDiagram";
import HeroCollage from "./HeroCollage";
import Script from "next/script";
import { MobileMenu } from "./Moments";

/*
  Kind: software (AI calling agents for businesses).
  Deal: the client's palette (ink #0F172A, indigo #4F46E5, coral #F97361, mist), Funnel Display / Funnel Sans + DM Mono,
  hero triptych, nav-centre, footer-statement, close-word, rhythm space, buttons arrow, the client's logo as the mark,
  moments counter-rolls (pricing figures) and liquid-type (languages statement).
*/

export interface PublicPack { slug: string; name: string; pricePaise: number; agents: number; users: number; concurrent: number; custom: boolean }

const MAIN = "Create your workspace";
const NAV = [["#product", "Product"], ["#how", "How it works"], ["#languages", "Languages"], ["#pricing", "Pricing"], ["#faq", "FAQ"]] as const;

const LANGS = [["नमस्ते", "Hindi"], ["నమస్కారం", "Telugu"], ["ನಮಸ್ಕಾರ", "Kannada"], ["வணக்கம்", "Tamil"], ["آداب", "Urdu"], ["Hello", "English"]] as const;

const STEPS = [
  ["Pick an agent", "Start from a template for admissions, reminders, collections or feedback, or describe the job in your own words."],
  ["Add your contacts", "Upload an Excel or CSV sheet, or send contacts from your own software through the API."],
  ["Your agent starts calling", "It calls in your customer's language, inside the hours you set, and saves every answer as the call ends."],
] as const;

const FAQ = [
  ["Do I need any technical skills?", "No. If you can fill a spreadsheet, you can run an agent. Templates do most of the setup, and you can test-call your own phone before going live."],
  ["Which languages can the agents speak?", "English, Hindi, Telugu, Kannada, Tamil and Urdu, including the mixed speech most customers use, like Hindi and English in one sentence."],
  ["How is calling billed?", "Your plan covers the platform for a year. Call time is billed per minute from a prepaid wallet you top up when you like, so you only pay for calls actually made."],
  ["Will customers know they are talking to AI?", "Yes. Every call opens by saying it is an automated assistant and that the call may be recorded."],
  ["Can it connect to my software?", "Yes. Push contacts and pull results through the REST API, get a webhook when each call finishes, or receive scheduled PDF reports by email."],
  ["What is coming next?", "WhatsApp agents, Google Business Profile agents and workflows that chain agents together. They will run from the same account."],
] as const;

function Arrow({ size = "h-8 w-8" }: { size?: string }) {
  return <span aria-hidden="true" className={`arr ${size}`}><svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg></span>;
}

function MainButton({ big = false, full = false, extra = "" }: { big?: boolean; full?: boolean; extra?: string }) {
  return (
    <Link href="/signup" className={`mk-btn mk-btn-main ${big ? "h-14 pl-6 pr-2.5 text-lg sm:h-16 sm:pl-7 sm:pr-3 sm:text-xl" : "h-11 pl-5 pr-1.5 text-[0.95rem]"} ${full ? "w-full justify-between" : ""} ${extra}`}>
      {MAIN}<Arrow size={big ? "h-11 w-11" : "h-8 w-8"} />
    </Link>
  );
}

function SectionHead({ id, title, lead }: { id: string; title: string; lead: string }) {
  return (
    <div className="max-w-3xl">
      <h2 id={id} className="h2 text-slate-900">{title}</h2>
      <p className="lead mt-5">{lead}</p>
    </div>
  );
}

export default function Landing({ packs }: { packs: PublicPack[] }) {
  const priced = packs.filter(p => !p.custom).sort((a, b) => a.pricePaise - b.pricePaise);
  const enterprise = packs.find(p => p.custom);
  const cheapest = priced[0], top = priced[priced.length - 1];
  const rupees = (paise: number) => formatInr(paise).replace(/\.00$/, "");

  return (
    <div className="mk overflow-x-clip bg-slate-50 text-slate-900">
      {/* nav-centre: the name left, the sections in the middle, sign-in and the main action right */}
      <header className="nav fixed inset-x-0 top-0 z-50 h-[72px] border-b border-slate-200 bg-slate-50">
        <div className="wrap flex h-full items-center gap-4">
          <a href="#top" aria-label="BotBricks, back to top" className="shrink-0"><Logo /></a>
          <nav aria-label="Sections" className="hidden flex-1 items-center justify-center gap-7 xl:flex">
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
        {/* Hero: triptych. The headline, the product at work in the middle, the one big action on the right line. */}
        <section aria-labelledby="hero-title" className="hero-ground relative min-h-[100svh] pb-6 pt-[96px] sm:pb-16 sm:pt-[120px] lg:h-[100svh] lg:min-h-[640px]">
          <div className="wrap relative z-[1] h-full">
          <div className="hero-text grid h-full gap-4 sm:gap-8 [&>*]:min-w-0 lg:grid-cols-12 lg:grid-rows-2 lg:gap-x-6 lg:gap-y-8 xl:grid-rows-1" data-enter>
            <div className="flex flex-col justify-center lg:col-span-5 lg:row-start-1 lg:justify-end xl:col-span-3 xl:justify-center" style={{ ["--i" as string]: 0 }}>
              <h1 id="hero-title" className="font-display text-[40px] leading-[1.04] tracking-[-0.04em] text-slate-900 sm:text-[52px]">AI agents that call customers</h1>
              <p className="mt-4 text-base leading-6 text-slate-600">In English, Hindi, Telugu, Kannada, Tamil and Urdu. Each answer is saved to your results as the call ends.</p>
            </div>
            <div className="relative sm:h-[480px] lg:col-span-7 lg:col-start-6 lg:row-span-2 lg:row-start-1 lg:h-auto xl:col-span-6 xl:col-start-4 xl:row-span-1" style={{ ["--i" as string]: 1 }}>
              <HeroCollage />
            </div>
            <div className="flex flex-col justify-center gap-4 lg:col-span-5 lg:row-start-2 lg:justify-start xl:col-span-3 xl:col-start-10 xl:row-start-1 xl:justify-center" style={{ ["--i" as string]: 2 }}>
              <span className="hidden lg:block"><MainButton big extra="xl:w-full xl:justify-between xl:pl-5 xl:text-lg" /></span>
              <span className="lg:hidden"><MainButton big full /></span>
              <p className="text-sm text-slate-600">Plans from {cheapest ? rupees(cheapest.pricePaise) : "₹30,000"} a year + GST.{" "}
                <a href="#pricing" className="mk-link text-slate-900">See pricing</a></p>
            </div>
          </div>
          </div>
        </section>

        {/* The product, big */}
        <section aria-labelledby="product-title" id="product" className="screen screen-m2">
          <div className="wrap">
            <SectionHead id="product-title" title="What your agent saves from every call" lead="Open any call to hear it, read it and see the answers it saved. Export the whole campaign to Excel whenever you like." />
            <div className="mt-9"><AppFrame /></div>
          </div>
        </section>

        {/* How it works: the steps beside the flow */}
        <section aria-labelledby="how-title" id="how" className="screen screen-tab2 screen-m2">
          <div className="wrap grid items-start gap-12 lg:grid-cols-12 lg:gap-6">
            <div className="lg:col-span-5">
              <h2 id="how-title" className="h2 text-slate-900">Three steps to your first campaign</h2>
              <ol className="mt-10 space-y-8">
                {STEPS.map(([t, b], i) => (
                  <li key={t} className="grid grid-cols-[3.5rem_1fr] gap-x-4 border-t border-slate-200 pt-6">
                    <span className="font-mono text-sm text-coral-700">0{i + 1}</span>
                    <div><h3 className="font-display text-xl tracking-tight text-slate-900">{t}</h3><p className="mt-1.5 leading-relaxed text-slate-600">{b}</p></div>
                  </li>
                ))}
              </ol>
            </div>
            <div className="lg:col-span-6 lg:col-start-7">
              <div className="tt-diagram w-full rounded-3xl border border-slate-200 bg-slate-100/60 p-5 sm:p-8"><FlowDiagram /></div>
            </div>
          </div>
        </section>

        {/* Languages: the statement, set very large; it ripples under the pointer */}
        <section aria-labelledby="lang-title" id="languages" className="screen">
          <div className="wrap">
            <h2 id="lang-title" data-moment="liquid-type" className="mo-lt__type font-display text-slate-900">
              Talks the way your <span className="text-coral-600">customers</span> talk.
            </h2>
            <p className="lead mt-8">Six languages today, mixed mid-sentence the way people really speak. Every call opens by saying it is an automated assistant.</p>
            <div className="mt-10 sm:mt-14 tt-langs">
            <ul className="grid grid-cols-2 gap-x-6 gap-y-6 sm:grid-cols-3 lg:grid-cols-6">
              {LANGS.map(([g, n]) => (
                <li key={n} className="border-t-2 border-slate-900 pt-4">
                  <p lang={n === "Hindi" ? "hi" : n === "Telugu" ? "te" : n === "Kannada" ? "kn" : n === "Tamil" ? "ta" : n === "Urdu" ? "ur" : "en"} className="text-[1.4rem] leading-tight text-slate-900 sm:text-[1.65rem] tt-greet">{g}</p>
                  <p className="mt-2 font-mono text-xs uppercase tracking-wider text-slate-500">{n}</p>
                </li>
              ))}
            </ul>
            </div>
          </div>
        </section>

        {/* Features: four open cards, each with the screen it describes */}
        <section aria-labelledby="features-title" id="features" className="screen screen-tab2 screen-lg2 screen-m2">
          <div className="wrap">
            <SectionHead id="features-title" title="Tools for the team that runs the calls" lead="Everything a calling team needs, from the hours it works to who can see the results." />
            <div className="mt-8 grid gap-x-6 gap-y-7 sm:mt-12 sm:grid-cols-2 sm:gap-y-10 xl:grid-cols-4">
              <Feature flip={false} title="Dashboards for every agent" body="Pick a ready-made dashboard for your business, or let AI suggest charts from the answers.">
                <div className="flex h-full flex-col">
                  <p className="text-sm text-slate-500">Visits booked</p>
                  <p className="font-display text-3xl tracking-tight text-slate-900">128</p>
                  <div aria-hidden="true" className="mt-auto flex h-14 items-end gap-1.5 sm:h-24">{[5, 7, 4, 8, 6, 9, 7, 10].map((b, i) => <span key={i} className={`flex-1 rounded-t ${i === 7 ? "bg-coral" : "bg-slate-200"}`} style={{ height: `${b * 10}%` }} />)}</div>
                </div>
              </Feature>
              <Feature flip title="Calling hours and retries" body="Set the days and hours, how often to try again, and what to do when a call reaches voicemail.">
                <dl className="space-y-0">
                  {[["Days", "Mon to Sat"], ["Hours", "10:00 to 19:00"], ["No answer", "Retry twice, 2 h apart"], ["Voicemail", "Leave a short message"]].map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-3 border-b border-slate-100 py-2.5 text-sm last:border-0 [&:nth-child(4)]:max-sm:hidden"><dt className="text-slate-500">{k}</dt><dd className="text-right font-medium text-slate-900">{v}</dd></div>
                  ))}
                </dl>
              </Feature>
              <Feature flip={false} title="Do-not-call checks before calling" body="Numbers on your own list, or the platform's, are skipped before the agent dials.">
                <ul className="space-y-0">
                  {[["+91 98••• ••210", "Called", "text-green-700"], ["+91 90••• ••644", "Skipped: do-not-call", "text-red-700"], ["+91 97••• ••062", "Called", "text-green-700"], ["+91 93••• ••518", "Called", "text-green-700"]].map(([n, s, c]) => (
                    <li key={n} className="flex justify-between gap-3 border-b border-slate-100 py-2.5 text-sm last:border-0 [&:nth-child(4)]:max-sm:hidden"><span className="font-mono text-slate-700">{n}</span><span className={`text-right font-medium ${c}`}>{s}</span></li>
                  ))}
                </ul>
              </Feature>
              <Feature flip title="Agent access by branch and role" body="Give each branch its own data. Admins, managers and read-only viewers; every change is logged.">
                <p className="text-sm text-slate-500">Pune branch</p>
                <ul className="mt-1">
                  {[["Anita", "Admin"], ["Vikram", "Manager"], ["Sara", "Viewer"]].map(([n, r]) => (
                    <li key={n} className="flex items-center gap-3 border-b border-slate-100 py-2 text-sm">
                      <span aria-hidden="true" className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-slate-100 text-xs font-medium text-slate-700">{n?.slice(0, 1)}</span>
                      <span className="min-w-0 flex-1 truncate text-slate-900">{n}</span>
                      <span className="shrink-0 text-slate-600">{r}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-3 font-mono text-xs leading-relaxed text-slate-500">Vikram changed calling hours · 2 min ago</p>
              </Feature>
            </div>
          </div>
        </section>

        {/* Pricing: the real figures roll once; the plans come from the catalogue */}
        <section aria-labelledby="pricing-title" id="pricing" className="screen screen-tab2 screen-lg2 screen-m2">
          <div className="wrap">
            <SectionHead id="pricing-title" title="Plans by the year, calls by the minute" lead="The plan sets your agents, seats and calls at once. Call time comes from a prepaid wallet you top up when you like." />
            {cheapest && top ? (
              <>
                <dl data-moment="counter-rolls" className="tt-hide mt-10 hidden grid-cols-1 gap-6 sm:grid sm:grid-cols-3">
                  <div><dt className="sr-only">Lowest price</dt><dd className="font-display text-[clamp(2.2rem,4vw,2.9rem)] leading-none tracking-tight text-slate-900"><span data-count>{rupees(cheapest.pricePaise)}</span></dd><dd className="mt-2 text-sm text-slate-600">a year for the {cheapest.name} plan, plus GST</dd></div>
                  <div><dt className="sr-only">Languages</dt><dd className="font-display text-[clamp(2.2rem,4vw,2.9rem)] leading-none tracking-tight text-slate-900"><span data-count>6</span></dd><dd className="mt-2 text-sm text-slate-600">languages on every plan</dd></div>
                  <div><dt className="sr-only">Calls at once</dt><dd className="font-display text-[clamp(2.2rem,4vw,2.9rem)] leading-none tracking-tight text-slate-900"><span data-count>{top.concurrent}</span></dd><dd className="mt-2 text-sm text-slate-600">calls at the same time on {top.name}</dd></div>
                </dl>
                <div className={`mt-7 grid gap-4 sm:grid-cols-2 sm:gap-6 ${priced.length + (enterprise ? 1 : 0) >= 4 ? "xl:grid-cols-4" : "xl:grid-cols-3"}`}>
                  {priced.map(p => (
                    <Plan key={p.slug} name={p.name} price={rupees(p.pricePaise)} unit="/ year + GST" href={`/signup?plan=${p.slug}`} cta={`Choose ${p.name}`}
                      facts={[`${p.agents} active agent${p.agents === 1 ? "" : "s"}`, `${p.users} team member${p.users === 1 ? "" : "s"}`, `${p.concurrent} call${p.concurrent === 1 ? "" : "s"} at once`]} />
                  ))}
                  {enterprise && <Plan name={enterprise.name} price="Custom" unit="for large teams" href="/signup?plan=enterprise" cta="Talk to us"
                    facts={["Agents and seats as you need", "Higher calling limits", "Volume pricing on minutes"]} />}
                </div>
              </>
            ) : <p className="mt-10 text-slate-600">Plans are shown once you sign in.</p>}
          </div>
        </section>

        {/* FAQ */}
        <section aria-labelledby="faq-title" id="faq" className="screen screen-m2">
          <div className="wrap grid gap-10 lg:grid-cols-12 lg:gap-6">
            <div className="lg:col-span-5">
              <h2 id="faq-title" className="h2 text-slate-900">Questions about BotBricks</h2>
              <p className="lead mt-5">Still unsure? Create a workspace and test-call your own phone first. Nothing goes out until you start a campaign.</p>
              <div data-ui="test-call" className="panel mt-10 max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-soft">
                <div className="flex items-center gap-3">
                  <LogoMark className="h-9 w-9 shrink-0" />
                  <div className="min-w-0"><p className="font-medium text-slate-900">Test call</p><p className="text-sm text-slate-500">Admissions follow-up agent</p></div>
                </div>
                <div className="mt-4 flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
                  <span className="text-sm text-slate-500">Your number</span>
                  <span className="ml-auto font-mono text-sm text-slate-900">+91 98••• ••210</span>
                </div>
                <div className="mt-3 flex items-center gap-2 text-sm text-slate-600">
                  <span className="h-2 w-2 rounded-full bg-green-600" />Ringing your phone · only you hear this call
                </div>
              </div>
            </div>
            <div className="lg:col-span-6 lg:col-start-7">
              {FAQ.map(([q, a], i) => (
                <details key={q} open={i === 0} className="group border-b border-slate-200 first:border-t">
                  <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-6 py-6 font-display text-[1.4rem] tracking-tight text-slate-900">
                    {q}
                    <span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-slate-300 text-slate-700 transition group-hover:border-slate-900"><span className="transition group-open:rotate-45">+</span></span>
                  </summary>
                  <p className="-mt-1 pb-7 pr-14 text-[1.05rem] leading-relaxed text-slate-600">{a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
      </main>

      <Script type="module" src="/assets/moments/moments.js" strategy="afterInteractive" />

      {/* footer.closing: close-word on the lit ground, then the links */}
      <footer id="contact" className="closing closing-ground relative min-h-[100svh] overflow-hidden bg-ink pb-12 pt-[96px] text-snow sm:pb-[72px] sm:pt-[120px] lg:h-[100svh]">
        <div className="wrap relative z-[1] flex min-h-[calc(100svh-144px)] flex-col sm:min-h-[calc(100svh-192px)] lg:h-full lg:min-h-0">
          <div className="flex flex-1 flex-col">
          <div className="grid items-start gap-8 lg:grid-cols-12 lg:gap-6">
            <div className="lg:col-span-6">
              <h2 className="h2 text-snow">Put your first agent on the phone today</h2>
              <p className="mt-5 max-w-[52ch] text-lg text-[#C9CEDF]">Pick a template, add a few numbers and test-call yourself in the next ten minutes.</p>
            </div>
            <div className="lg:col-span-6 lg:col-start-7"><Link href="/signup" className="mk-btn h-14 shrink-0 bg-snow text-lg sm:h-16 sm:text-xl pl-7 pr-3 text-ink hover:shadow-[0_16px_36px_-14px_rgb(249_115_97/.7)]">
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
            </nav>
            <p>© {new Date().getFullYear()} BotBricks · Product names and logos are trademarks of their owners.</p>
          </div>
        </div>
      </footer>
    </div>
  );
}

/** Open feature cards: the panel and its words, the panel first on odd cards and last on even ones. */
function Feature({ title, body, children, flip }: { title: string; body: string; children: ReactNode; flip: boolean }) {
  return (
    <article className={`flex gap-4 sm:gap-5 ${flip ? "flex-col sm:flex-col-reverse sm:justify-end" : "flex-col"}`}>
      <div data-ui="panel" className="panel overflow-hidden rounded-2xl border border-slate-200 bg-white p-4 shadow-soft sm:h-[15.5rem] sm:p-5 tt-panel">{children}</div>
      <div>
        <h3 className="font-display text-xl tracking-tight text-slate-900">{title}</h3>
        <p className="mt-1.5 leading-relaxed text-slate-600">{body}</p>
      </div>
    </article>
  );
}

function Plan({ name, price, unit, facts, href, cta }: { name: string; price: string; unit: string; facts: string[]; href: string; cta: string }) {
  return (
    <div className="card flex flex-col rounded-2xl border border-slate-200 bg-white p-4 shadow-soft sm:p-5">
      <h3 className="font-display text-xl tracking-tight text-slate-900">{name}</h3>
      <p className="mt-4 font-display text-[1.75rem] leading-none tracking-tight text-slate-900 sm:text-[2.1rem]">{price}</p>
      <p className="mt-2 text-sm text-slate-500">{unit}</p>
      <ul className="mt-4 flex-1 space-y-2 text-[0.95rem] text-slate-700 sm:mt-5">
        {facts.map(f => <li key={f} className="flex gap-2.5"><span aria-hidden="true" className="mt-[0.55em] h-1.5 w-3 shrink-0 rounded-sm bg-coral" />{f}</li>)}
      </ul>
      <Link href={href} className="mk-btn mk-btn-line mt-5 h-11 w-full sm:mt-6 text-[0.95rem]">{cta}</Link>
    </div>
  );
}
