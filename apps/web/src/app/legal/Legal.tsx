import Link from "next/link";
import type { ReactNode } from "react";
import { BRAND, COMPANY } from "@botbricks/config";

export function LegalPage({ title, updated, children }: { title: string; updated: string; children: ReactNode }) {
  return (
    <main className="page">
      <Link href="/" className="text-sm text-brand">← Home</Link>
      <h1 className="page-title mt-2">{title}</h1>
      <p className="page-sub">{BRAND.name} · Last updated {updated}</p>
      <article className="prose-legal mt-4">{children}</article>
      <nav aria-label="Legal" className="mt-8 flex flex-wrap gap-4 text-sm"><Link href="/legal/privacy" className="text-brand hover:underline">Privacy</Link><Link href="/legal/terms" className="text-brand hover:underline">Terms</Link><Link href="/legal/consent" className="text-brand hover:underline">Consent and calls</Link><Link href="/legal/refunds" className="text-brand hover:underline">Refunds</Link><Link href="/contact" className="text-brand hover:underline">Contact</Link></nav>
      <p className="mt-4 max-w-3xl text-xs text-slate-500">{BRAND.name} is a unit of {COMPANY.legalName}. Registered office: {COMPANY.address}. CIN: {COMPANY.cin}.</p>
    </main>
  );
}
