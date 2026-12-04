"use client";

/** Last-resort boundary (errors in the root layout itself). Must render its own html/body. */
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", padding: "2rem", background: "#f8fafc", color: "#0f172a" }}>
        <main role="alert" style={{ maxWidth: 520, margin: "4rem auto", textAlign: "center" }}>
          <h1 style={{ fontSize: "1.5rem" }}>Something went wrong</h1>
          <p>The app could not start this page. Please try again in a moment.</p>
          <button type="button" onClick={reset} style={{ marginTop: "1rem", padding: "0.5rem 1rem", background: "#1d4ed8", color: "#fff", border: 0, borderRadius: 6 }}>Try again</button>
        </main>
      </body>
    </html>
  );
}
