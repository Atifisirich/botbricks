/** Shown while a page's server data loads (skeleton, announced politely to screen readers). */
export default function Loading() {
  return (
    <main className="page" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading</span>
      <div className="h-7 w-56 animate-pulse rounded bg-slate-200" />
      <div className="mt-2 h-4 w-80 max-w-full animate-pulse rounded bg-slate-200" />
      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map(i => <div key={i} className="h-24 animate-pulse rounded-lg border border-slate-200 bg-white" />)}
      </div>
      <div className="mt-6 h-64 animate-pulse rounded-lg border border-slate-200 bg-white" />
    </main>
  );
}
