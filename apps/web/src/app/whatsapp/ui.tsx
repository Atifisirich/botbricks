import Link from "next/link";
import type { ReactNode } from "react";
import { Empty, Shell } from "@/lib/campaigns/ui";

const TABS = [
  { href: "/whatsapp", label: "Inbox" },
  { href: "/whatsapp/campaigns", label: "Campaigns" },
  { href: "/whatsapp/templates", label: "Templates" },
  { href: "/settings/integrations", label: "Number settings" },
];

/** Shared frame for the WhatsApp pages: the app's Shell plus a small tab row. */
export function WaShell({ title, subtitle, active, flash, actions, children }: { title: string; subtitle?: ReactNode; active: string; flash?: { error?: string; ok?: string }; actions?: ReactNode; children: ReactNode }) {
  return (
    <Shell title={title} subtitle={subtitle} flash={flash} actions={actions}>
      <nav aria-label="WhatsApp" className="-mt-2 mb-5 flex flex-wrap gap-1 border-b border-slate-200 text-sm">
        {TABS.map(t => (
          <Link key={t.href} href={t.href} aria-current={t.href === active ? "page" : undefined}
            className={`-mb-px border-b-2 px-3 py-2 font-medium ${t.href === active ? "border-brand text-brand" : "border-transparent text-slate-600 hover:text-slate-900"}`}>{t.label}</Link>))}
      </nav>
      {children}
    </Shell>
  );
}

export function NotAvailable() {
  return (
    <Shell title="WhatsApp Agents">
      <Empty title="WhatsApp Agents is not switched on for your account yet">
        <p>It needs the product to be launched and a WhatsApp plan on your account. <Link href="/products/whatsapp" className="text-brand underline">Learn more and get notified</Link>.</p>
      </Empty>
    </Shell>
  );
}

const HANDOVER: Record<string, { label: string; cls: string }> = {
  agent: { label: "Agent replying", cls: "bg-green-100 text-green-800" },
  human: { label: "Team member", cls: "bg-indigo-100 text-indigo-800" },
  requested: { label: "Needs a person", cls: "bg-amber-100 text-amber-800" },
};
export function HandoverBadge({ state }: { state: string }) {
  const h = HANDOVER[state] ?? HANDOVER.agent!;
  return <span className={`inline-block rounded px-2 py-0.5 text-xs font-medium ${h.cls}`}>{h.label}</span>;
}

export const TEMPLATE_STATUS: Record<string, string> = {
  APPROVED: "bg-green-100 text-green-800", PENDING: "bg-amber-100 text-amber-800", REJECTED: "bg-red-100 text-red-800", PAUSED: "bg-slate-200 text-slate-700", DISABLED: "bg-slate-200 text-slate-700", DELETED: "bg-slate-100 text-slate-500",
};
