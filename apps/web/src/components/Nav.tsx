"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

export interface NavLink { href: string; label: string; icon: string }
export interface NavProduct { slug: string; name: string; launched: boolean; href: string }
interface Props {
  brandName: string; tenantName: string; roleLabel: string; walletLabel: string | null;
  main: NavLink[]; settings: NavLink[]; admin: NavLink[]; products: NavProduct[]; children?: ReactNode;
}

const ICONS: Record<string, string> = {
  home: "M3 11l9-8 9 8v9a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1v-9z",
  agent: "M12 3a4 4 0 014 4v1h1a3 3 0 013 3v4a3 3 0 01-3 3H7a3 3 0 01-3-3v-4a3 3 0 013-3h1V7a4 4 0 014-4zM9 13h.01M15 13h.01M10 17h4",
  contacts: "M16 11a4 4 0 10-8 0 4 4 0 008 0zM4 21a8 8 0 0116 0",
  campaign: "M3 11v2a1 1 0 001 1h2l5 4V6L6 10H4a1 1 0 00-1 1zM15 9a4 4 0 010 6M18 6a8 8 0 010 12",
  results: "M9 5h10M9 12h10M9 19h10M4 5h.01M4 12h.01M4 19h.01",
  dashboard: "M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z",
  billing: "M3 7a2 2 0 012-2h14a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2V7zM3 10h18M7 15h3",
  plug: "M9 3v5M15 3v5M7 8h10v3a5 5 0 01-10 0V8zM12 16v5",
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
          className={`flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${on ? "bg-brand-50 text-brand-dark" : "text-slate-700 hover:bg-slate-100"}`}>
          <Icon name={n.icon} />{n.label}
        </Link>
      </li>
    );
  };

  return (
    <div className="min-h-screen lg:flex">
      <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-slate-200 bg-white px-4 py-2 lg:hidden">
        <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} aria-controls="app-sidebar" aria-label={open ? "Close menu" : "Open menu"}
          className="rounded-md border border-slate-300 p-2 text-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand">
          <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d={open ? "M6 6l12 12M18 6L6 18" : "M4 7h16M4 12h16M4 17h16"} /></svg>
        </button>
        <Link href="/" className="font-semibold text-brand-dark">{brandName}</Link>
        {walletLabel && <Link href="/billing" className="ml-auto rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700" aria-label={`Wallet balance ${walletLabel}`}>{walletLabel}</Link>}
      </header>

      {open && <div className="fixed inset-0 z-30 bg-slate-900/40 lg:hidden" onClick={() => setOpen(false)} aria-hidden="true" />}

      <aside id="app-sidebar" aria-label="Main"
        className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col overflow-y-auto border-r border-slate-200 bg-white p-3 transition-transform lg:sticky lg:top-0 lg:z-auto lg:h-screen lg:translate-x-0 ${open ? "translate-x-0" : "-translate-x-full"}`}>
        <Link href="/" className="mb-3 flex items-center gap-2 px-2 py-1 text-lg font-semibold text-brand-dark">
          <span aria-hidden="true" className="grid h-7 w-7 place-items-center rounded bg-brand text-sm text-white">B</span>{brandName}
        </Link>

        <details className="mb-3 rounded-md border border-slate-200 bg-slate-50 text-sm">
          <summary className="cursor-pointer list-none rounded-md px-3 py-2 font-medium text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand">
            <span className="block text-xs font-normal text-slate-500">Product</span>{current?.name}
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
        </details>

        <nav aria-label="Primary" className="flex-1">
          <ul className="space-y-0.5">{main.map(link)}</ul>
          <p className="mb-1 mt-5 px-3 text-xs font-semibold uppercase tracking-wide text-slate-500">Settings</p>
          <ul className="space-y-0.5">{settings.map(link)}</ul>
          {admin.length > 0 && <>
            <p className="mb-1 mt-5 px-3 text-xs font-semibold uppercase tracking-wide text-slate-500">Platform</p>
            <ul className="space-y-0.5">{admin.map(link)}</ul>
          </>}
        </nav>

        <div className="mt-4 border-t border-slate-200 px-2 pt-3 text-xs text-slate-600">
          <div className="truncate font-medium text-slate-800" title={tenantName}>{tenantName}</div>
          <div>{roleLabel}</div>
          {walletLabel && <Link href="/billing" className="mt-1 inline-block text-brand hover:underline">Wallet {walletLabel}</Link>}
          <div className="mt-2 flex gap-3"><Link href="/legal/privacy" className="hover:underline">Privacy</Link><Link href="/legal/terms" className="hover:underline">Terms</Link></div>
        </div>
      </aside>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
