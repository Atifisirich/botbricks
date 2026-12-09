"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Logo } from "./brand/Logo";
import ThemeToggle from "./brand/ThemeToggle";

export interface NavLink { href: string; label: string; icon: string }
export interface NavProduct { slug: string; name: string; launched: boolean; href: string }
interface Props {
  brandName: string; tenantName: string; roleLabel: string; walletLabel: string | null;
  main: NavLink[]; settings: NavLink[]; admin: NavLink[]; products: NavProduct[]; children?: ReactNode;
}

const ICONS: Record<string, string> = {
  building: "M4 21V5a1 1 0 011-1h9a1 1 0 011 1v16M15 9h4a1 1 0 011 1v11M3 21h18M8 8h3M8 12h3M8 16h3",
  trend: "M3 17l6-6 4 4 8-8M15 7h6v6",
  tag: "M3 12V4a1 1 0 011-1h8l9 9-9 9-9-9zM7.5 7.5h.01",
  server: "M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01",
  ban: "M12 21a9 9 0 100-18 9 9 0 000 18zM5.6 5.6l12.8 12.8",
  home: "M3 11l9-8 9 8v9a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1v-9z",
  agent: "M12 3a4 4 0 014 4v1h1a3 3 0 013 3v4a3 3 0 01-3 3H7a3 3 0 01-3-3v-4a3 3 0 013-3h1V7a4 4 0 014-4zM9 13h.01M15 13h.01M10 17h4",
  contacts: "M16 11a4 4 0 10-8 0 4 4 0 008 0zM4 21a8 8 0 0116 0",
  campaign: "M3 11v2a1 1 0 001 1h2l5 4V6L6 10H4a1 1 0 00-1 1zM15 9a4 4 0 010 6M18 6a8 8 0 010 12",
  results: "M9 5h10M9 12h10M9 19h10M4 5h.01M4 12h.01M4 19h.01",
  dashboard: "M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z",
  billing: "M3 7a2 2 0 012-2h14a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2V7zM3 10h18M7 15h3",
  flow: "M4 4h6v6H4zM14 14h6v6h-6zM10 7h4a3 3 0 013 3v4",
  plug: "M9 3v5M15 3v5M7 8h10v3a5 5 0 01-10 0V8zM12 16v5",
  chat: "M21 12a8 8 0 01-11.6 7.1L4 20l1-4.6A8 8 0 1121 12zM8.5 12h.01M12 12h.01M15.5 12h.01",
  shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z",
  admin: "M12 15a3 3 0 100-6 3 3 0 000 6zM19 12a7 7 0 00-.1-1l2-1.6-2-3.4-2.4 1a7 7 0 00-1.7-1L14.5 3h-4l-.3 2.9a7 7 0 00-1.7 1l-2.4-1-2 3.4 2 1.6a7 7 0 000 2l-2 1.6 2 3.4 2.4-1a7 7 0 001.7 1l.3 2.9h4l.3-2.9a7 7 0 001.7-1l2.4 1 2-3.4-2-1.6c.1-.3.1-.7.1-1z",
};
function Icon({ name }: { name: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={ICONS[name] ?? ICONS.home} /></svg>;
}

const isActive = (path: string, href: string) => href === "/" ? path === "/" : path === href || path.startsWith(href + "/");

export default function Nav({ brandName, tenantName, roleLabel, walletLabel, main, settings, admin, products, children }: Props) {
  const path = usePathname() ?? "/";
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [path]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  const current = products.find(p => p.launched) ?? products[0];

  const link = (n: NavLink) => {
    const on = isActive(path, n.href);
    return (
      <li key={n.href}>
        <Link href={n.href} aria-current={on ? "page" : undefined}
          className={`group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-[0.95rem] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${on ? "bg-brand-50 text-brand-800" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"}`}>
          {on && <span aria-hidden="true" className="absolute inset-y-2 left-0 w-1 rounded-r-full bg-brand" />}<Icon name={n.icon} />{n.label}
        </Link>
      </li>
    );
  };

  return (
    <div className="min-h-screen lg:flex">
      <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-slate-200 bg-white/90 px-4 py-2.5 backdrop-blur lg:hidden">
        <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} aria-controls="app-sidebar" aria-label={open ? "Close menu" : "Open menu"}
          className="rounded-md border border-slate-300 p-2 text-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand">
          <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d={open ? "M6 6l12 12M18 6L6 18" : "M4 7h16M4 12h16M4 17h16"} /></svg>
        </button>
        <Link href="/" aria-label={`${brandName} home`}><Logo markClass="h-7 w-7" textClass="text-lg" /></Link>
        <div className="ml-auto flex items-center gap-2">{walletLabel && <Link href="/billing" className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700" aria-label={`Wallet balance ${walletLabel}`}>{walletLabel}</Link>}<ThemeToggle /></div>
      </header>

      {open && <div className="fixed inset-0 z-30 bg-slate-900/40 lg:hidden" onClick={() => setOpen(false)} aria-hidden="true" />}

      <aside id="app-sidebar" aria-label="Main"
        className={`fixed inset-y-0 left-0 z-40 flex w-72 flex-col overflow-y-auto border-r border-slate-200 bg-white px-4 py-5 transition-transform lg:sticky lg:top-0 lg:z-auto lg:h-screen lg:translate-x-0 ${open ? "translate-x-0" : "-translate-x-full"}`}>
        <div className="mb-5 flex items-center justify-between px-2">
          <Link href="/" aria-label={`${brandName} home`}><Logo /></Link>
          <ThemeToggle className="hidden lg:grid" />
        </div>

        {products.length > 0 && <details className="mb-5 rounded-xl border border-slate-200 bg-slate-50 text-sm">
          <summary className="cursor-pointer list-none rounded-xl px-3 py-2.5 font-semibold text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500">Product</span>{current?.name}
          </summary>
          <ul className="border-t border-slate-200 p-1" aria-label="Products">
            {products.map(p => (
              <li key={p.slug}>
                <Link href={p.href} aria-current={isActive(path, p.href) ? "page" : undefined} className="flex items-center justify-between gap-2 rounded px-2 py-1.5 hover:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand">
                  <span>{p.name}</span>
                  <span className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] ${p.launched ? "bg-green-100 text-green-800" : "bg-slate-200 text-slate-700"}`}>{p.launched ? "Live" : "Soon"}</span>
                </Link>
              </li>
            ))}
          </ul>
        </details>}

        <nav aria-label="Primary" className="flex-1">
          <ul className="space-y-1">{main.map(link)}</ul>
          {settings.length > 0 && <p className="mb-1.5 mt-6 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Settings</p>}
          <ul className="space-y-0.5">{settings.map(link)}</ul>
          {admin.length > 0 && (
            <div className="mt-6 rounded-2xl bg-ink p-3 text-snow shadow-lift">
              <p className="flex items-center gap-2 px-1 pb-2 text-[11px] font-semibold uppercase tracking-wider text-[#A1A6FB]"><span className="h-1.5 w-1.5 rounded-full bg-[#F97361]" />Platform owner</p>
              <ul className="space-y-0.5">{admin.map(n => {
                const on = isActive(path, n.href) && (n.href !== "/admin" || path === "/admin" || !admin.some(a => a.href !== n.href && isActive(path, a.href)));
                return <li key={n.href}><Link href={n.href} aria-current={on ? "page" : undefined}
                  className={`flex items-center gap-3 rounded-xl px-3 py-2 text-[0.95rem] font-medium transition-colors ${on ? "bg-snow/15 text-snow" : "text-[#C9CEDF] hover:bg-snow/10 hover:text-snow"}`}><Icon name={n.icon} />{n.label}</Link></li>;
              })}</ul>
            </div>
          )}
        </nav>

        <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
          <div className="truncate text-sm font-semibold text-slate-900" title={tenantName}>{tenantName}</div>
          <div>{roleLabel}</div>
          {walletLabel && <Link href="/billing" className="mt-2 flex items-center justify-between rounded-lg bg-white px-2.5 py-1.5 font-semibold text-slate-800 hover:text-brand"><span className="text-slate-500">Wallet</span>{walletLabel}</Link>}
          <div className="mt-2 flex gap-3"><Link href="/legal/privacy" className="hover:underline">Privacy</Link><Link href="/legal/terms" className="hover:underline">Terms</Link></div>
        </div>
      </aside>
      <div className="min-w-0 flex-1 animate-fade-up">{children}</div>
    </div>
  );
}
