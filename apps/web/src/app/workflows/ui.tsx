import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { requireCtx } from "@/lib/campaigns/action";
import { canEditWorkflows, workflowsAccess } from "@/lib/workflows/service";

/** Every workflows page: tenant scope from the session, product gate (else the coming-soon page), edit rights. */
export async function requireWorkflowsPage() {
  const { ctx, db } = await requireCtx();
  const access = await workflowsAccess(db, ctx.tenantId);
  if (!access.featureOn) redirect("/products/workflows");
  return { ctx, db, access, canEdit: !!ctx.team && canEditWorkflows(ctx) && access.entitled };
}

export function NotEntitled() {
  return (
    <div className="card mt-4 border-amber-200 bg-amber-50" role="status">
      <h2 className="card-title">AI Workflows is not on your plan yet</h2>
      <p className="mt-1 text-sm text-slate-700">You can look around, but workflows only run for businesses with an AI Workflows plan. <Link href="/billing" className="text-brand underline">See plans in Billing</Link>.</p>
    </div>
  );
}

const RUN_STYLE: Record<string, string> = { completed: "badge-green", failed: "badge-red", running: "badge-brand", waiting: "badge-amber", pending: "badge-slate", cancelled: "badge-slate",
  done: "badge-green", skipped: "badge-slate", retry: "badge-amber" };
export function RunBadge({ status }: { status: string }) {
  return <span className={RUN_STYLE[status] ?? "badge-slate"}>{status}</span>;
}

export function Flash({ ok, error }: { ok?: string; error?: string }) {
  if (error) return <div role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>;
  if (ok) return <div role="status" className="mt-4 rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">{ok}</div>;
  return null;
}

export function PageHead({ title, sub, back, actions }: { title: string; sub?: ReactNode; back?: { href: string; label: string }; actions?: ReactNode }) {
  return (
    <>
      {back && <Link href={back.href} className="text-sm text-brand">← {back.label}</Link>}
      <div className="mt-1 flex flex-wrap items-start justify-between gap-3">
        <div><h1 className="page-title">{title}</h1>{sub && <p className="page-sub max-w-3xl">{sub}</p>}</div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
    </>
  );
}

export function istTime(d: Date | string | null | undefined): string {
  if (!d) return "—";
  return new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: true }) + " IST";
}
