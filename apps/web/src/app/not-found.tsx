import Link from "next/link";

export const metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <main className="page">
      <div className="empty mx-auto max-w-xl">
        <h1 className="page-title">Page not found</h1>
        <p className="page-sub">The page you were looking for does not exist, or it belongs to another account.</p>
        <Link href="/" className="btn-primary mt-4">Go to home</Link>
      </div>
    </main>
  );
}
