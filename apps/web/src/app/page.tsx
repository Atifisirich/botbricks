import Link from "next/link";
import { BRAND } from "@botbricks/config";
import { PRODUCT_TILES, ONBOARDING_STEPS } from "@/lib/products";

export default function Home() {
  return (
    <main className="mx-auto max-w-6xl p-6">
      <header className="mb-8">
        <h1 className="text-3xl font-semibold text-brand-dark">{BRAND.name}</h1>
        <p className="text-slate-600">{BRAND.tagline}</p>
      </header>
      <section aria-labelledby="products" className="mb-10">
        <h2 id="products" className="mb-3 text-lg font-medium">Agent products</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {PRODUCT_TILES.map(p => p.launched ? (
            <Link key={p.slug} href={p.href} className="rounded-lg border border-brand bg-white p-4 shadow-sm hover:shadow">
              <div className="font-medium">{p.name}</div><p className="mt-1 text-sm text-slate-600">{p.blurb}</p>
              <span className="mt-3 inline-block rounded bg-green-100 px-2 py-0.5 text-xs text-green-800">Live</span>
            </Link>
          ) : (
            <div key={p.slug} className="rounded-lg border border-dashed border-slate-300 bg-white/60 p-4 opacity-80">
              <div className="font-medium">{p.name}</div><p className="mt-1 text-sm text-slate-600">{p.blurb}</p>
              <span className="mt-3 inline-block rounded bg-slate-200 px-2 py-0.5 text-xs">Coming soon</span>
            </div>
          ))}
        </div>
      </section>
      <section aria-labelledby="start">
        <h2 id="start" className="mb-3 text-lg font-medium">Get started</h2>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-700">{ONBOARDING_STEPS.map(s => <li key={s}>{s}</li>)}</ol>
      </section>
    </main>
  );
}
