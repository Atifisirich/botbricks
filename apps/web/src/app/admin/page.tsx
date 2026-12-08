import Link from "next/link";
import { formatInr } from "@botbricks/core";
import { requirePlatformAdminSession } from "@/lib/session";
import { pool } from "@/lib/db";
import { dateTimeIst } from "@/lib/billing/format";

export const dynamic = "force-dynamic";
export const metadata = { title: "Control room" };

const SECTIONS = [
  { href: "/admin/tenants", title: "Businesses", body: "Status, wallets, impersonation and limits for every customer." },
  { href: "/admin/costs", title: "Cost per minute", body: "What a minute costs you with Plivo or Sarvam voices, and profit by business." },
  { href: "/admin/finance", title: "Revenue and margins", body: "Collections, provider cost and margin by product." },
  { href: "/admin/catalog", title: "Packs and prices", body: "Plans, add-ons and per-minute rate cards shown to customers." },
  { href: "/admin/providers", title: "Plivo or Sarvam", body: "Choose the voices for each business, and set calling limits." },
  { href: "/admin/categories", title: "Categories and templates", body: "Starter agents and dashboards for each kind of business." },
  { href: "/admin/dnc", title: "Global do-not-contact", body: "Numbers no business on the platform may call." },
  { href: "/admin/settings", title: "Invoice details", body: "Your GSTIN, address and the seller block on invoices." },
  { href: "/admin/audit", title: "Audit log", body: "Who changed what, including actions taken while impersonating." },
];

export default async function AdminHome() {
  const s = await requirePlatformAdminSession();   // layouts are not re-run on client navigation: every page checks itself
  const [c, newest, audit] = await Promise.all([
    pool.query(`select (select count(*) from tenants)::int tenants, (select count(*) from tenants where status='active')::int active,
      (select count(*) from tenants where status='suspended')::int suspended, (select count(*) from memberships)::int members,
      (select count(*) from agents where status <> 'archived')::int agents,
      (select coalesce(sum(balance_paise),0) from wallets)::bigint wallets,
      (select count(*) from conversations where created_at > now() - interval '1 day')::int calls_today,
      (select count(*) from conversations where created_at > now() - interval '30 days')::int calls_30d,
      (select coalesce(sum(duration_sec),0) from conversations where created_at > now() - interval '30 days')::bigint secs_30d,
      (select coalesce(sum(total_paise),0) from invoices where issued_at > now() - interval '30 days')::bigint revenue_30d`).then(r => r.rows[0]),
    pool.query("select id, name, status, created_at from tenants order by created_at desc limit 5").then(r => r.rows),
    pool.query(`select a.action, a.target_type, a.created_at, coalesce(p.email, 'system') as actor, t.name as tenant from audit_logs a
      left join profiles p on p.user_id = a.actor_id left join tenants t on t.id = a.tenant_id order by a.created_at desc limit 6`).then(r => r.rows).catch(() => []),
  ]);
  const hour = Number(new Intl.DateTimeFormat("en-IN", { hour: "numeric", hour12: false, timeZone: "Asia/Kolkata" }).format(new Date()));
  const greet = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const name = (s.email.split("@")[0] ?? "").replace(/[0-9._-]+/g, " ").trim().split(" ")[0]?.replace(/^\w/, ch => ch.toUpperCase()) || "there";

  return (
    <main className="page space-y-8">
      <section className="relative overflow-hidden rounded-3xl bg-ink p-7 text-snow shadow-lift sm:p-10">
        <div aria-hidden="true" className="pointer-events-none absolute -right-20 -top-24 h-72 w-72 rounded-full bg-[#4F46E5] opacity-40 blur-3xl" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-24 right-40 h-56 w-56 rounded-full bg-[#F97361] opacity-25 blur-3xl" />
        <p className="relative text-xs font-semibold uppercase tracking-[0.16em] text-[#A1A6FB]">Control room</p>
        <h1 className="relative mt-2 font-display text-3xl font-bold tracking-tight sm:text-5xl">{greet}, {name}.</h1>
        <p className="relative mt-3 max-w-2xl text-base text-[#C9CEDF]">You run the whole BotBricks platform from here: every business, every rupee, every call.</p>
        <dl className="relative mt-8 grid grid-cols-2 gap-4 sm:grid-cols-4">
          {[["Businesses", c.tenants, `${c.active} active · ${c.suspended} suspended`], ["Revenue, last 30 days", formatInr(Number(c.revenue_30d)), "Invoiced, GST included"],
            ["Calls, last 30 days", Number(c.calls_30d).toLocaleString("en-IN"), `${Math.round(Number(c.secs_30d) / 60).toLocaleString("en-IN")} minutes · ${c.calls_today} today`],
            ["Wallet float", formatInr(Number(c.wallets)), `${c.members} users · ${c.agents} agents`]].map(([k, v, sub]) => (
            <div key={String(k)} className="rounded-2xl border border-snow/10 bg-snow/5 p-4 backdrop-blur">
              <dt className="text-xs font-medium text-[#98A0B8]">{k}</dt>
              <dd className="mt-1 font-display text-2xl font-bold sm:text-3xl">{v}</dd>
              <dd className="mt-1 text-xs text-[#98A0B8]">{sub}</dd>
            </div>
          ))}
        </dl>
        <div className="relative mt-6 flex flex-wrap gap-3">
          <Link href="/admin/tenants" className="btn bg-snow text-ink hover:bg-[#EEF0FF]">Manage businesses</Link>
          <Link href="/admin/catalog" className="btn border border-snow/20 text-snow hover:bg-snow/10">Edit prices</Link>
          <Link href="/admin/finance" className="btn border border-snow/20 text-snow hover:bg-snow/10">See revenue</Link>
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-5">
        <section className="card lg:col-span-3">
          <div className="flex items-center justify-between"><h2 className="card-title">Newest businesses</h2><Link href="/admin/tenants" className="text-sm font-semibold text-brand hover:underline">All businesses</Link></div>
          {newest.length === 0 ? <div className="empty mt-4"><p className="font-semibold">No businesses yet</p><p className="mt-1 text-sm text-slate-600">They appear here as soon as someone signs up.</p></div> : (
            <ul className="mt-3 divide-y divide-slate-100">{newest.map(t => (
              <li key={t.id} className="flex items-center justify-between gap-3 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-50 font-display font-bold text-brand-800">{String(t.name).slice(0, 1).toUpperCase()}</span>
                  <div className="min-w-0"><Link href={`/admin/tenants/${t.id}`} className="truncate font-semibold text-slate-900 hover:text-brand">{t.name}</Link><p className="text-xs text-slate-500">Joined {dateTimeIst(t.created_at)}</p></div>
                </div>
                <span className={t.status === "active" ? "badge-green" : t.status === "suspended" ? "badge-red" : "badge-slate"}>{t.status}</span>
              </li>))}</ul>)}
        </section>
        <section className="card lg:col-span-2">
          <div className="flex items-center justify-between"><h2 className="card-title">Recent activity</h2><Link href="/admin/audit" className="text-sm font-semibold text-brand hover:underline">Audit log</Link></div>
          {audit.length === 0 ? <p className="mt-4 text-sm text-slate-600">Nothing has happened yet.</p> : (
            <ol className="mt-4 space-y-4">{audit.map((a, i) => (
              <li key={i} className="relative pl-5">
                <span aria-hidden="true" className="absolute left-0 top-1.5 h-2 w-2 rounded-full bg-brand" />
                <p className="text-sm font-medium text-slate-900">{String(a.action).replace(/[._]/g, " ")}{a.tenant ? <span className="font-normal text-slate-500"> · {a.tenant}</span> : null}</p>
                <p className="text-xs text-slate-500">{a.actor} · {dateTimeIst(a.created_at)}</p>
              </li>))}</ol>)}
        </section>
      </div>

      <section>
        <h2 className="card-title mb-4">Everything you control</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {SECTIONS.map(x => (
            <Link key={x.href} href={x.href} className="card card-hover group block">
              <p className="font-display text-base font-semibold text-slate-900 group-hover:text-brand">{x.title}</p>
              <p className="mt-1.5 text-sm text-slate-600">{x.body}</p>
              <span aria-hidden="true" className="mt-3 inline-block text-brand transition group-hover:translate-x-1">→</span>
            </Link>
          ))}
        </div>
      </section>
    </main>
  );
}
