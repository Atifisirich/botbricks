import Link from "next/link";
import { BRAND, COMPANY } from "@botbricks/config";

export const metadata = { title: "Contact us" };

export default function Contact() {
  return (
    <main className="page">
      <Link href="/" className="text-sm text-brand">← Home</Link>
      <h1 className="page-title mt-2">Contact us</h1>
      <p className="page-sub">Questions about {BRAND.name}, your plan or a payment? Call or write to us.</p>
      <div className="mt-6 grid max-w-3xl gap-4 sm:grid-cols-2">
        <section className="card"><h2 className="stat-label">Phone</h2><a href={`tel:${COMPANY.phone.replace(/ /g, "")}`} className="mt-1 block text-lg font-semibold text-brand">{COMPANY.phone}</a></section>
        <section className="card"><h2 className="stat-label">Email</h2><a href={`mailto:${COMPANY.email}`} className="mt-1 block break-words text-lg font-semibold text-brand">{COMPANY.email}</a></section>
        <section className="card sm:col-span-2">
          <h2 className="stat-label">Company</h2>
          <p className="mt-1 text-slate-800">{BRAND.name} is a unit of {COMPANY.legalName}.</p>
          <p className="mt-1 text-slate-600">Registered office: {COMPANY.address}</p>
          <p className="mt-1 text-slate-600">CIN: {COMPANY.cin}</p>
        </section>
      </div>
      <p className="mt-6 text-sm"><Link href="/legal/refunds" className="text-brand hover:underline">Refunds and cancellation</Link> · <Link href="/legal/terms" className="text-brand hover:underline">Terms</Link> · <Link href="/legal/privacy" className="text-brand hover:underline">Privacy</Link></p>
    </main>
  );
}
