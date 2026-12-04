import Link from "next/link";
import type { ReactNode } from "react";
import { BRAND } from "@botbricks/config";

export const LEGAL_REVIEW_NOTE = "DRAFT PLACEHOLDER. This text has not been reviewed by a lawyer. Replace it with reviewed policy text before launch.";

export function LegalPage({ title, updated, children }: { title: string; updated: string; children: ReactNode }) {
  return (
    <main className="page">
      <Link href="/" className="text-sm text-brand">← Home</Link>
      <h1 className="page-title mt-2">{title}</h1>
      <p className="page-sub">{BRAND.name} · Last updated {updated}</p>
      <p role="note" className="mt-3 max-w-3xl rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{LEGAL_REVIEW_NOTE}</p>
      <article className="prose-legal mt-4">{children}</article>
      <nav aria-label="Legal" className="mt-8 flex gap-4 text-sm"><Link href="/legal/privacy" className="text-brand hover:underline">Privacy</Link><Link href="/legal/terms" className="text-brand hover:underline">Terms</Link><Link href="/legal/consent" className="text-brand hover:underline">Consent and calls</Link></nav>
    </main>
  );
}
