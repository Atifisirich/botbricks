import Link from "next/link";
import type { ReactNode } from "react";
import { Logo, LogoMark } from "@/components/brand/Logo";
import ThemeToggle from "@/components/brand/ThemeToggle";

/** Presentational helpers for the auth / team / settings / admin pages. Server-component safe. */
export const btn = "inline-flex items-center justify-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-700 active:scale-[.98] disabled:opacity-50";
export const btnGhost = "inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50";
export const btnDanger = "inline-flex items-center justify-center rounded-xl border border-red-300 bg-white px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50";
export const inputCls = "w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm focus:border-brand focus:outline-none focus:ring-4 focus:ring-brand/15";
export const labelCls = "mb-1 block text-sm font-medium text-slate-700";
export const cardCls = "rounded-2xl border border-slate-200/80 bg-white p-5 shadow-soft";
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

/** Two-panel frame for login / signup / reset pages: the brand on the left, the form on the right. */
export function AuthCard({ title, subtitle, children, wide }: { title: string; subtitle?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <main className="grid min-h-screen lg:grid-cols-[1fr_1.1fr]">
      <aside className="relative hidden overflow-hidden bg-ink p-12 text-snow lg:flex lg:flex-col">
        <div aria-hidden="true" className="pointer-events-none absolute -left-24 top-1/4 h-96 w-96 rounded-full bg-[#4F46E5] opacity-40 blur-3xl" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-24 right-0 h-80 w-80 rounded-full bg-[#F97361] opacity-25 blur-3xl" />
        <Link href="/" className="relative inline-flex items-center gap-2.5 font-display text-xl font-bold"><LogoMark className="h-9 w-9" /><span>Bot<span className="text-[#A1A6FB]">Bricks</span></span></Link>
        <div className="relative my-auto max-w-md">
          <LogoMark className="h-20 w-20" animated />
          <p className="mt-8 font-display text-4xl font-bold leading-tight tracking-tight">AI agents that call your customers and get the work done.</p>
          <p className="mt-4 text-lg text-[#C9CEDF]">Reminders, follow-ups, bookings and surveys in English, Hindi, Telugu, Kannada and Tamil.</p>
        </div>
        <p className="relative text-sm text-[#98A0B8]">Built for growing businesses, brick by brick.</p>
      </aside>
      <div className="relative flex items-center justify-center p-5 sm:p-10">
        <div className="absolute right-5 top-5"><ThemeToggle /></div>
        <div className={`w-full ${wide ? "max-w-xl" : "max-w-md"} animate-fade-up`}>
          <Link href="/" className="mb-8 inline-block lg:hidden"><Logo /></Link>
          <h1 className="font-display text-3xl font-bold tracking-tight text-slate-900">{title}</h1>
          {subtitle ? <p className="mt-2 mb-6 text-base text-slate-600">{subtitle}</p> : <div className="mb-6" />}
          {children}
        </div>
      </div>
    </main>
  );
}

/** "Continue with Google". Rendered only once Google sign-in is switched on (GOOGLE_SIGNIN=on) so nobody hits a disabled provider. */
export function GoogleButton({ action, next, label = "Continue with Google" }: { action: (f: FormData) => Promise<void>; next: string; label?: string }) {
  if (process.env.GOOGLE_SIGNIN !== "on") return null;
  return (
    <>
      <form action={action}>
        <input type="hidden" name="next" value={next} />
        <button className={`${btnGhost} w-full py-3`}>
          <svg viewBox="0 0 48 48" className="h-5 w-5" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
          {label}
        </button>
      </form>
      <div className="my-5 flex items-center gap-3 text-xs font-medium uppercase tracking-wider text-slate-400"><span className="h-px flex-1 bg-slate-200" />or with email<span className="h-px flex-1 bg-slate-200" /></div>
    </>
  );
}

const SETTINGS_NAV = [{ href: "/team", label: "Team" }, { href: "/settings/branches", label: "Branches" }, { href: "/settings/business", label: "Business profile" }];
/** Page frame for team / settings pages (the global app shell is owned elsewhere; this is only a local sub-nav). */
export function Page({ title, subtitle, flash, children, nav = true }: { title: string; subtitle?: ReactNode; flash?: { error?: string; ok?: string }; children: ReactNode; nav?: boolean }) {
  return (
    <main className="mx-auto max-w-5xl px-4 py-6 sm:px-8 sm:py-10">
      {nav && <nav className="mb-6 inline-flex gap-1 rounded-xl border border-slate-200 bg-white p-1 text-sm">{SETTINGS_NAV.map(n => <Link key={n.href} href={n.href} className="rounded-lg px-3 py-1.5 font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900">{n.label}</Link>)}</nav>}
      <h1 className="page-title">{title}</h1>
      {subtitle && <p className="page-sub">{subtitle}</p>}
      <div className="mt-6"><Flash {...flash} />{children}</div>
    </main>
  );
}
