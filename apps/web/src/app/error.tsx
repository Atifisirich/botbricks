"use client";
import { useEffect } from "react";
import Link from "next/link";

/** Route-level error boundary: keeps the shell, shows a plain-English message, never leaks internals. */
export default function RouteError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return (
    <main className="page" role="alert">
      <div className="empty mx-auto max-w-xl">
        <h1 className="page-title">Something went wrong</h1>
        <p className="page-sub">We could not load this page. Your data is safe. Please try again; if it keeps happening, contact support{error.digest ? ` and quote reference ${error.digest}` : ""}.</p>
        <div className="mt-4 flex justify-center gap-3">
          <button type="button" onClick={reset} className="btn-primary">Try again</button>
          <Link href="/" className="btn-secondary">Go to home</Link>
        </div>
      </div>
    </main>
  );
}
