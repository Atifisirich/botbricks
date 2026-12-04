import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { pool } from "@/lib/db";
import { getSession } from "@/lib/session";
import { productBySlug } from "@/lib/products";
import { getInterest } from "@/lib/interest";
import { gbpAccess } from "@/lib/gbp";
import { whatsappAvailable, workflowsFeatureOn } from "@botbricks/jobs";
import { Banner } from "../../agents/ui";
import { notifyMeAction, withdrawInterestAction } from "./actions";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const p = productBySlug((await params).slug);
  return { title: p ? `${p.name} (coming soon)` : "Product" };
}

/** Placeholder page for products that are architecture-ready but not launched. */
export default async function ProductPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  const p = productBySlug(slug);
  if (!p) notFound();
  if (p.launched) redirect(p.href);
  if (p.slug === "workflows" && await workflowsFeatureOn(pool)) redirect("/workflows");
  const s = await getSession();
  if (p.slug === "whatsapp" && await whatsappAvailable(pool, s.tenantId)) redirect("/whatsapp"); // switched on for this tenant
  if (p.slug === "gbp" && (await gbpAccess(s.tenantId)).ok) redirect("/gbp/reviews");
  const interest = await getInterest(pool, { tenantId: s.tenantId, userId: s.userId, role: s.role }, p.slug);

  return (
    <main className="page max-w-4xl">
      <Link href="/" className="text-sm text-brand">← Home</Link>
      <div className="mt-2 flex flex-wrap items-center gap-3"><h1 className="page-title">{p.name}</h1><span className="badge-slate">Coming soon</span></div>
      <p className="page-sub max-w-2xl">{p.pitch}</p>
      <Banner msg={sp.ok} error={sp.error} />

      <div className="mt-6 grid gap-6 md:grid-cols-2">
        <section className="card" aria-labelledby="examples">
          <h2 id="examples" className="card-title">What it will do for you</h2>
          <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm text-slate-700">{p.examples?.map(x => <li key={x}>{x}</li>)}</ul>
        </section>
        <section className="card" aria-labelledby="arch">
          <h2 id="arch" className="card-title">Already built into the platform</h2>
          <p className="mt-1 text-xs text-slate-600">This channel is architecture-ready: the foundations are in place and shared with Calling Agents.</p>
          <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm text-slate-700">{p.architecture?.map(x => <li key={x}>{x}</li>)}</ul>
        </section>
      </div>

      <section className="card mt-6" aria-labelledby="notify">
        <h2 id="notify" className="card-title">Notify me</h2>
        {interest.registered ? (
          <>
            <p className="mt-1 text-sm text-slate-700" data-testid="interest-registered">You are on the list. We will let you know when {p.name} opens.{interest.note ? ` Your note: "${interest.note}"` : ""}</p>
            <form action={withdrawInterestAction} className="mt-3"><input type="hidden" name="slug" value={p.slug} /><button className="btn-secondary">Remove me from the list</button></form>
          </>
        ) : (
          <form action={notifyMeAction} className="mt-2 max-w-lg space-y-3">
            <input type="hidden" name="slug" value={p.slug} />
            <div><label htmlFor="note" className="label">What would you use it for? (optional)</label>
              <textarea id="note" name="note" rows={3} maxLength={500} className="input" placeholder="For example: answer parent questions about fees on WhatsApp" /></div>
            <button className="btn-primary">Notify me when it is ready</button>
            <p className="hint">We store your interest against your account only to decide what to build next. {interest.tenantCount > 0 ? `${interest.tenantCount} ${interest.tenantCount === 1 ? "person" : "people"} at your business already asked.` : ""}</p>
          </form>
        )}
      </section>

      <p className="mt-6 text-sm text-slate-600">Looking for something that works today? <Link href="/agents" className="text-brand hover:underline">Calling Agents</Link> are live.</p>
    </main>
  );
}
