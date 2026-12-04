import type { ReactNode } from "react";
import Link from "next/link";
import { formatInr } from "@botbricks/core";
import { Logo, LogoMark } from "@/components/brand/Logo";
import ThemeToggle from "@/components/brand/ThemeToggle";
import AppFrame from "./AppFrame";
import FlowDiagram from "./FlowDiagram";
import HeroStory from "./HeroStory";
import DashboardDemo from "./DashboardDemo";
import Script from "next/script";
import { MobileMenu } from "./Moments";

/*
  Kind: software (AI agents for businesses: calling live; WhatsApp, Google Business Profile and workflows coming).
  Deal: the client's palette (ink #0F172A, indigo #4F46E5, coral #F97361, mist), Funnel Display / Funnel Sans + DM Mono,
  hero split (words left, one call told in five steps right), nav-centre, footer-statement, close-word, rhythm space, buttons arrow, the client's logo as the mark,
  moments counter-rolls (pricing figures) and liquid-type (languages statement).
*/

export interface PublicPack { slug: string; name: string; pricePaise: number; agents: number; users: number; concurrent: number; custom: boolean }

const MAIN = "Create your workspace";
const NAV = [["#products", "Products"], ["#how", "How it works"], ["#dashboards", "Dashboards"], ["#tools", "Tools"], ["#pricing", "Pricing"], ["#faq", "FAQ"]] as const;

const LANGS = [["नमस्ते", "Hindi"], ["నమస్కారం", "Telugu"], ["ನಮಸ್ಕಾರ", "Kannada"], ["வணக்கம்", "Tamil"], ["آداب", "Urdu"], ["Hello", "English"]] as const;

const STEPS = [
  ["Pick an agent", "Start from a template for admissions, reminders, collections or feedback, or describe the job in your own words."],
  ["Add your contacts", "Upload an Excel or CSV sheet, or send contacts from your own software through the API."],
  ["Your agent starts calling", "It calls in your customer's language, inside the hours you set, and saves every answer as the call ends."],
] as const;

const DASH = [
  ["A starter dashboard for every agent", "Built from the questions it asks: yes-or-no answers become rates, amounts become totals and averages."],
  ["Ask for any agent chart in plain words", "Type “fees promised by grade” and the chart is added. Thirteen chart types, from numbers to funnels."],
  ["A weekly insight with next steps", "A short note on what changed this week and what to try next."],
  ["Branch and role access for each agent", "Each branch sees its own numbers. Export to Excel or email a PDF on a schedule."],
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

function SectionHead({ id, title, lead, split = false }: { id: string; title: string; lead: string; split?: boolean }) {
  if (split) return (
    <div className="grid items-start gap-5 lg:grid-cols-12 lg:gap-6">
      <h2 id={id} className="h2 text-slate-900 lg:col-span-6 lg:!max-w-none">{title}</h2>
      <p className="lead lg:col-span-6 lg:col-start-7 lg:!max-w-none">{lead}</p>
    </div>
  );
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
        {/* Hero: split. The promise and the action left; one call told start to finish right. */}
        <section aria-labelledby="hero-title" className="hero-ground relative min-h-[100svh] pb-6 pt-[96px] sm:pb-12 sm:pt-[120px] lg:h-[100svh] lg:min-h-[680px]">
          <div className="wrap relative z-[1] h-full">
          <div className="hero-text grid h-full content-center items-start gap-8 [&>*]:min-w-0 lg:grid-cols-12 lg:gap-6" data-enter>
            <div className="lg:col-span-5" style={{ ["--i" as string]: 0 }}>
              <h1 id="hero-title" className="font-display text-[40px] leading-[1.02] tracking-[-0.04em] text-slate-900 sm:text-[52px]">AI agents that call, chat and follow up for your business</h1>
              <p className="mt-4 max-w-[46ch] text-lg leading-7 text-slate-600 sm:mt-5">Calling agents are live today in six Indian languages. WhatsApp, Google Business Profile and workflow agents are coming to the same account.</p>
              <div className="mt-6 sm:mt-8"><MainButton big /></div>
              <p className="mt-4 text-sm text-slate-600">Plans from {cheapest ? rupees(cheapest.pricePaise) : "₹30,000"} a year + GST.{" "}
                <a href="#pricing" className="mk-link text-slate-900">See pricing</a></p>
            </div>
            <div className="relative lg:col-span-6 lg:col-start-7" style={{ ["--i" as string]: 1 }}>
              <HeroStory />
            </div>
          </div>
          </div>
        </section>

        {/* Products: every agent BotBricks makes, live or coming */}
        <section aria-labelledby="products-title" id="products" className="screen screen-tab2 screen-m2">
          <div className="wrap">
            <SectionHead split id="products-title" title="One account, four kinds of agent" lead="Build an agent once: what it asks, knows and saves. Put it on calls today, then on WhatsApp, Google and workflows as each launches." />
            <div className="mt-6 grid gap-3 sm:gap-4 lg:grid-cols-12 lg:gap-x-6">
              <ProductCard className="lg:col-span-6" icon={<span className="grid h-10 w-10 place-items-center rounded-xl bg-slate-900 text-slate-50"><svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2" /></svg></span>}
                name="Calling Agents" live body="Outbound campaigns, inbound calls and one-off calls. Every answer lands in your results, dashboards and reports." href="#calls" link="See a call">
                <ul className="divide-y divide-slate-100">
                  {[["Priya Sharma", "Admissions · Hindi", "Visit booked", "bg-green-100 text-green-800"], ["Ravi Kumar", "EMI reminder · Telugu", "Will pay Friday", "bg-green-100 text-green-800"], ["Meena R.", "Clinic · Tamil", "Moved to 12:00", "bg-amber-100 text-amber-800"], ["Arjun Rao", "Feedback · Kannada", "Rated 5 of 5", "bg-green-100 text-green-800"]].map(([n, r, o, c], i) => (
                    <li key={n} className={`flex items-center gap-3 py-2.5 ${i === 3 ? "max-xl:hidden" : i === 2 ? "max-sm:hidden" : ""}`}>
                      <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-slate-100 text-sm font-medium text-slate-700">{n?.slice(0, 1)}</span>
                      <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium text-slate-900">{n}</span><span className="block truncate text-xs text-slate-500">{r}</span></span>
                      <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${c}`}>{o}</span>
                    </li>
                  ))}
                </ul>
              </ProductCard>
              <div className="flex flex-col gap-3 sm:gap-4 lg:col-span-6">
                <ProductCard className="lg:flex-1" icon={<Ico small src="/icons/whatsapp.svg" />} name="WhatsApp Agents" body="Answer questions, send reminders and take replies on WhatsApp Business.">
                  <div className="space-y-1.5 text-sm">
                    <p className="ml-auto w-fit rounded-2xl rounded-br-md bg-[#DCF8C6] px-3 py-1.5 text-[#1F2C1F]">What is the fee for Class 3?</p>
                    <p className="w-fit rounded-2xl rounded-bl-md bg-slate-100 px-3 py-1.5 text-slate-800">₹18,000 a term. Shall I send the payment link?</p>
                  </div>
                </ProductCard>
                <ProductCard className="lg:flex-1" icon={<Ico small src="/icons/google-icon.svg" />} name="Google Business Profile Agents" body="Review replies drafted for your approval, questions answered, updates posted.">
                  <div className="text-sm">
                    <p className="text-slate-900"><span aria-label="5 stars" className="text-amber-500">★★★★★</span> “Caring teachers, easy admission.”</p>
                    <p className="mt-1.5 rounded-xl border border-dashed border-slate-300 px-3 py-1.5 text-slate-700">Reply drafted · waiting for your approval</p>
                  </div>
                </ProductCard>
                <ProductCard className="lg:flex-1" icon={<span className="grid h-8 w-8 place-items-center rounded-lg bg-brand-50 text-brand-700"><svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="3" width="6" height="6" rx="1.5" /><rect x="15" y="15" width="6" height="6" rx="1.5" /><path d="M9 6h4a2 2 0 012 2v7" /></svg></span>} name="AI Workflows" body="When a call ends a certain way, the next step runs by itself.">
                  <ol className="flex flex-wrap items-center gap-1.5 text-xs">
                    {["Call ends: will pay", "Next morning", "WhatsApp payment link"].map((t, i) => (
                      <li key={t} className="flex items-center gap-1.5">
                        {i > 0 && <span aria-hidden="true" className="text-slate-400">→</span>}
                        <span className={`rounded-lg px-2.5 py-1 font-medium ${i === 2 ? "bg-coral-50 text-coral-700" : "bg-slate-100 text-slate-700"}`}>{t}</span>
                      </li>
                    ))}
                  </ol>
                </ProductCard>
              </div>
            </div>
          </div>
        </section>

        {/* Calling, big: one campaign's calls beside the open call */}
        <section aria-labelledby="calls-title" id="calls" className="screen screen-m2">
          <div className="wrap">
            <SectionHead id="calls-title" title="What a calling agent saves from every call" lead="Open any call to hear it, read it and see the answers it saved. Export the whole campaign to Excel whenever you like." />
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

        {/* Dashboards: what they show, how they get made */}
        <section aria-labelledby="dash-title" id="dashboards" className="screen screen-tab2 screen-m2">
          <div className="wrap grid items-start gap-10 [&>*]:min-w-0 lg:grid-cols-12 lg:gap-6">
            <div className="lg:col-span-5">
              <h2 id="dash-title" className="h2 text-slate-900">Agent dashboards that build themselves</h2>
              <ol className="mt-8 space-y-5">
                {DASH.map(([t, b], i) => (
                  <li key={t} className="grid grid-cols-[2.75rem_1fr] gap-x-3 border-t border-slate-200 pt-4">
                    <span className="font-mono text-sm text-coral-700">0{i + 1}</span>
                    <div><h3 className="font-display text-xl tracking-tight text-slate-900">{t}</h3><p className="mt-1 leading-relaxed text-slate-600">{b}</p></div>
                  </li>
                ))}
              </ol>
            </div>
            <div className="lg:col-span-6 lg:col-start-7"><DashboardDemo /></div>
          </div>
        </section>

        {/* Tools: eight tiles, each showing the tool itself */}
        <section aria-labelledby="tools-title" id="tools" className="screen screen-tab2 screen-lg2 screen-m2">
          <div className="wrap">
            <SectionHead split id="tools-title" title="Eight tools for the team that runs your agents" lead="The controls a busy team needs around every agent: when it calls, who it skips, where results go and who can see them." />
            <ul className="mt-6 grid gap-3 sm:mt-8 sm:grid-cols-2 sm:gap-4 xl:grid-cols-4 xl:gap-6">
              <Tool v={0} title="Calling hours and retries" body="Days, hours and how often to try again.">
                <div className="flex flex-wrap gap-1">{["M", "T", "W", "T", "F", "S", "S"].map((d, i) => <span key={i} className={`grid h-7 w-7 place-items-center rounded-lg text-xs font-medium ${i < 6 ? "bg-slate-900 text-slate-50" : "bg-slate-100 text-slate-400"}`}>{d}</span>)}</div>
                <p className="mt-2.5 font-mono text-xs text-slate-600">10:00 to 19:00 · retry ×2, 2 h apart</p>
              </Tool>
              <Tool v={1} title="Do-not-call checks" body="Listed numbers are skipped before dialling.">
                <p className="flex justify-between gap-2 text-sm"><span className="font-mono text-slate-700">+91 98••• ••210</span><span className="font-medium text-green-700">Called</span></p>
                <p className="mt-2 flex justify-between gap-2 text-sm"><span className="font-mono text-slate-400 line-through">+91 90••• ••644</span><span className="font-medium text-red-700">Skipped</span></p>
              </Tool>
              <Tool v={2} title="Contacts from Excel or CSV" body="Upload a sheet; columns are matched for you.">
                <div className="flex items-center gap-3"><Ico src="/icons/xlsx.svg" /><div className="min-w-0"><p className="truncate text-sm font-medium text-slate-900">parents-june.xlsx</p><p className="text-xs text-slate-500">1,240 contacts · 12 duplicates removed</p></div></div>
              </Tool>
              <Tool v={3} title="Results to Excel" body="Every answer as a column, ready to filter.">
                <div className="grid grid-cols-3 overflow-hidden rounded-lg border border-slate-200 text-[11px]">
                  {["Name", "Will pay", "Amount", "Ravi K.", "Fri", "₹4,500", "Asha P.", "Mon", "₹3,200"].map((c, i) => <span key={i} className={`truncate border-b border-r border-slate-100 px-1.5 py-1 ${i < 3 ? "bg-slate-50 font-medium text-slate-600" : "text-slate-800"}`}>{c}</span>)}
                </div>
              </Tool>
              <Tool v={3} title="PDF reports by email" body="Daily or weekly, to the people you choose.">
                <div className="flex items-center gap-3"><Ico src="/icons/pdf2.svg" /><div className="min-w-0"><p className="truncate text-sm font-medium text-slate-900">Daily collections report</p><p className="text-xs text-slate-500">7:00 pm · to 3 people</p></div></div>
              </Tool>
              <Tool v={2} title="API and webhooks" body="Send contacts in, get results out as calls end.">
                <div className="flex items-center gap-3"><Ico src="/icons/json.svg" /><p className="min-w-0 font-mono text-xs leading-relaxed text-slate-700">POST call.completed<br /><span className="text-green-700">200 OK · 84 ms</span></p></div>
              </Tool>
              <Tool v={1} title="Branches and roles" body="Each branch sees its own data and people.">
                <ul className="flex -space-x-2">{["A", "V", "S", "K"].map((n, i) => <li key={i} className={`grid h-8 w-8 place-items-center rounded-full text-xs font-medium ring-2 ring-white ${["bg-slate-900 text-slate-50", "bg-coral-100 text-coral-800", "bg-brand-100 text-brand-800", "bg-slate-200 text-slate-700"][i]}`}>{n}</li>)}</ul>
                <p className="mt-2.5 text-xs text-slate-600">Pune branch · Admin, Manager, Viewer</p>
              </Tool>
              <Tool v={0} title="Audit log" body="Who changed what, and when.">
                <p className="font-mono text-xs leading-relaxed text-slate-700">Vikram changed calling hours<br /><span className="text-slate-500">Pune · 2 min ago</span></p>
              </Tool>
            </ul>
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

function Ico({ src, small = false }: { src: string; small?: boolean }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" width={40} height={40} className={`${small ? "h-8 w-8" : "h-10 w-10"} shrink-0`} />;
}

/** A product: its icon, name and status, a line on what it does, and a small picture of it at work. */
function ProductCard({ name, body, icon, children, live = false, href, link, className = "" }: { name: string; body: string; icon: ReactNode; children: ReactNode; live?: boolean; href?: string; link?: string; className?: string }) {
  return (
    <article className={`card flex flex-col gap-3.5 rounded-3xl border border-slate-200 bg-white p-3.5 shadow-soft sm:p-5 lg:flex-row lg:items-center lg:gap-5 lg:py-4 ${live ? "lg:flex-col lg:items-stretch" : ""} ${className}`}>
      <div className={live ? "" : "lg:w-[50%] lg:shrink-0"}>
        <div className="flex items-center gap-3">
          {icon}
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${live ? "bg-green-100 text-green-800" : "bg-amber-100 text-amber-800"}`}>{live ? "Live" : "Coming soon"}</span>
        </div>
        <h3 className="mt-2.5 font-display text-xl leading-tight tracking-tight text-slate-900">{name}</h3>
        <p className={`mt-1 text-slate-600 ${live ? "leading-relaxed" : "text-[0.95rem] leading-snug"}`}>{body}</p>
      </div>
      <div data-ui="panel" className={`panel min-w-0 flex-1 rounded-2xl bg-slate-50 p-3.5 ring-1 ring-slate-100 ${live ? "mt-auto" : ""}`}>{children}</div>
      {href && link && <a href={href} className="mk-link w-fit text-[0.95rem] font-medium text-slate-900">{link} <span aria-hidden="true">→</span></a>}
    </article>
  );
}

/** A tool: a small live picture of it, then its name and one line. */
function Tool({ title, body, children, v }: { title: string; body: string; children: ReactNode; v: 0 | 1 | 2 | 3 }) {
  // four ways to draw a tool, each used twice: panel above or below the words, on a white card or an ink one
  const below = v === 1 || v === 3, ink = v >= 2;
  return (
    <li className={`card flex gap-3 rounded-2xl border p-3.5 shadow-soft sm:gap-4 sm:p-5 ${below ? "flex-col-reverse justify-end" : "flex-col"} ${ink ? "border-ink bg-ink" : "border-slate-200 bg-white"}`}>
      <div data-ui="panel" className="panel flex min-h-[4rem] flex-col justify-center rounded-xl bg-slate-50 p-3 ring-1 ring-slate-100 sm:min-h-[5.5rem]">{children}</div>
      <div>
        <h3 className={`font-display text-xl leading-snug tracking-tight ${ink ? "text-snow" : "text-slate-900"}`}>{title}</h3>
        <p className={`mt-1 text-[0.95rem] leading-snug max-sm:hidden ${ink ? "text-[#C9CEDF]" : "text-slate-600"}`}>{body}</p>
      </div>
    </li>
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
