import Link from "next/link";
import { formatInr } from "@botbricks/core";
import type { ReactNode } from "react";

/** Small presentational helpers shared by the contacts / campaigns / results / integrations pages. Server-component safe. */

export const btn = "inline-flex items-center justify-center rounded-md bg-brand px-3 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50";
export const btnGhost = "inline-flex items-center justify-center rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50";
export const btnDanger = "inline-flex items-center justify-center rounded-md border border-red-300 bg-white px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50";
export const input = "w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand";
export const label = "mb-1 block text-sm font-medium text-slate-700";
export const card = "rounded-lg border border-slate-200 bg-white p-4 shadow-sm";

const NAV = [
  { href: "/contacts", label: "Contacts" },
  { href: "/contacts/dnc", label: "Do not contact" },
  { href: "/campaigns", label: "Campaigns" },
  { href: "/results", label: "Results" },
  { href: "/settings/integrations", label: "Integrations" },
];

export function Shell({ title, subtitle, back, actions, flash, bare, children }: {
  title: string; subtitle?: ReactNode; back?: { href: string; label: string }; actions?: ReactNode; flash?: { error?: string; ok?: string }; /** Leave out the row of section links, to save room. */ bare?: boolean; children: ReactNode;
}) {
  return (
    <main className="mx-auto max-w-6xl p-4 sm:p-6">
      {!bare && <nav aria-label="Sections" className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <Link href="/" className="text-brand">Home</Link>
        {NAV.map(n => <Link key={n.href} href={n.href} className="text-slate-600 hover:text-brand">{n.label}</Link>)}
      </nav>}
      {back && <Link href={back.href} className="text-sm text-brand">← {back.label}</Link>}
      <div className="mt-1 mb-4 flex flex-wrap items-start justify-between gap-3">
        <div><h1 className="text-2xl font-semibold">{title}</h1>{subtitle && <p className="mt-1 text-sm text-slate-600">{subtitle}</p>}</div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      <Flash {...flash} />
      {children}
    </main>
  );
}

export function Flash({ error, ok }: { error?: string; ok?: string }) {
  if (!error && !ok) return null;
  return <div role={error ? "alert" : "status"} className={`mb-4 rounded-md border px-3 py-2 text-sm ${error ? "border-red-200 bg-red-50 text-red-800" : "border-green-200 bg-green-50 text-green-800"}`}>{error ?? ok}</div>;
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="rounded-lg border border-dashed border-slate-300 bg-white/60 p-8 text-center"><p className="font-medium">{title}</p>{children && <div className="mt-2 text-sm text-slate-600">{children}</div>}</div>;
}

const STATUS_STYLE: Record<string, string> = {
  running: "bg-green-100 text-green-800", completed: "bg-blue-100 text-blue-800", paused: "bg-amber-100 text-amber-800", stopped: "bg-slate-200 text-slate-700",
  draft: "bg-slate-100 text-slate-700", scheduled: "bg-indigo-100 text-indigo-800", failed: "bg-red-100 text-red-800", no_answer: "bg-amber-100 text-amber-800", busy: "bg-amber-100 text-amber-800",
};
export function StatusBadge({ status }: { status: string }) {
  return <span className={`inline-block rounded px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[status] ?? "bg-slate-100 text-slate-700"}`}>{status.replace(/_/g, " ")}</span>;
}

/** Money in INR with GST clearly marked. */
export function Inr({ paise, gst = "excl" }: { paise: number; gst?: "excl" | "incl" | "none" }) {
  const v = formatInr(paise);
  return <span className="whitespace-nowrap">{v}{gst !== "none" && <span className="ml-1 text-xs text-slate-500">({gst === "excl" ? "excl." : "incl."} GST)</span>}</span>;
}

export function istDateTime(d: Date | string | null | undefined): string {
  if (!d) return "—";
  return new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true }) + " IST";
}

export const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
export type SearchParams = Promise<Record<string, string | string[] | undefined>>;
export const pageParam = (v: string | string[] | undefined) => Math.max(1, parseInt(first(v) ?? "1", 10) || 1);

export function Pager({ base, page, pageSize, total, params = {} }: { base: string; page: number; pageSize: number; total: number; params?: Record<string, string | undefined> }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return <p className="mt-3 text-sm text-slate-500">{total} {total === 1 ? "row" : "rows"}</p>;
  const href = (p: number) => `${base}?${new URLSearchParams({ ...Object.fromEntries(Object.entries(params).filter(([, v]) => v)) as Record<string, string>, page: String(p) })}`;
  return (
    <div className="mt-3 flex items-center justify-between text-sm text-slate-600">
      <span>{total} rows · page {page} of {pages}</span>
      <span className="flex gap-2">
        {page > 1 && <Link className={btnGhost} href={href(page - 1)}>Previous</Link>}
        {page < pages && <Link className={btnGhost} href={href(page + 1)}>Next</Link>}
      </span>
    </div>
  );
}
