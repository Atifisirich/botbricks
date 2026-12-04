import Link from "next/link";
import type { ReactNode } from "react";

/** Presentational helpers for the auth / team / settings / admin pages. Server-component safe. */
export const btn = "inline-flex items-center justify-center rounded-md bg-brand px-3 py-2 text-sm font-medium text-white hover:bg-brand-dark disabled:opacity-50";
export const btnGhost = "inline-flex items-center justify-center rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50";
export const btnDanger = "inline-flex items-center justify-center rounded-md border border-red-300 bg-white px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50";
export const inputCls = "w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand";
export const labelCls = "mb-1 block text-sm font-medium text-slate-700";
export const cardCls = "rounded-lg border border-slate-200 bg-white p-4 shadow-sm";
export const th = "py-1 pr-3 text-left font-medium text-slate-500";

export type SP = Promise<Record<string, string | string[] | undefined>>;
export const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export function Flash({ error, ok }: { error?: string; ok?: string }) {
  if (!error && !ok) return null;
  return <p role={error ? "alert" : "status"} className={`mb-4 rounded-md border px-3 py-2 text-sm ${error ? "border-red-300 bg-red-50 text-red-800" : "border-green-300 bg-green-50 text-green-800"}`}>{error || ok}</p>;
}
export function Field({ label, name, type = "text", defaultValue, required, placeholder, hint, autoComplete, minLength }: { label: string; name: string; type?: string; defaultValue?: string | number | null; required?: boolean; placeholder?: string; hint?: string; autoComplete?: string; minLength?: number }) {
  return <label className="block"><span className={labelCls}>{label}</span><input className={inputCls} name={name} type={type} defaultValue={defaultValue ?? undefined} required={required} placeholder={placeholder} autoComplete={autoComplete} minLength={minLength} />{hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}</label>;
}

/** Centered card for login / signup / reset pages. */
export function AuthCard({ title, subtitle, children, wide }: { title: string; subtitle?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <main className="mx-auto flex min-h-screen items-center justify-center p-4">
      <div className={`w-full ${wide ? "max-w-xl" : "max-w-sm"} ${cardCls}`}>
        <h1 className="text-xl font-semibold text-brand-dark">{title}</h1>
        {subtitle && <p className="mt-1 mb-4 text-sm text-slate-600">{subtitle}</p>}
        {children}
      </div>
    </main>
  );
}

const SETTINGS_NAV = [{ href: "/team", label: "Team" }, { href: "/settings/branches", label: "Branches" }, { href: "/settings/business", label: "Business profile" }];
/** Page frame for team / settings pages (the global app shell is owned elsewhere; this is only a local sub-nav). */
export function Page({ title, subtitle, flash, children, nav = true }: { title: string; subtitle?: ReactNode; flash?: { error?: string; ok?: string }; children: ReactNode; nav?: boolean }) {
  return (
    <main className="mx-auto max-w-4xl p-4 sm:p-6">
      {nav && <nav className="mb-4 flex gap-4 text-sm">{SETTINGS_NAV.map(n => <Link key={n.href} href={n.href} className="text-brand underline">{n.label}</Link>)}</nav>}
      <h1 className="text-2xl font-semibold text-brand-dark">{title}</h1>
      {subtitle && <p className="mt-1 text-sm text-slate-600">{subtitle}</p>}
      <div className="mt-4"><Flash {...flash} />{children}</div>
    </main>
  );
}
