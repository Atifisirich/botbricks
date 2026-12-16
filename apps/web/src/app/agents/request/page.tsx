import Link from "next/link";
import { pool } from "@/lib/db";
import { getSession } from "@/lib/session";
import { REQUEST_KINDS, REQUEST_STATUS, listRequests } from "@/lib/studio";
import { dateTimeIst } from "@/lib/billing/format";
import { requestAction } from "@/app/studio/actions";
import { Banner } from "../ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Ask our team" };

export default async function RequestPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string; kind?: string; about?: string }> }) {
  const sp = await searchParams, s = await getSession();
  const requests = await listRequests(pool, s.tenantId);
  const kind = sp.kind && sp.kind in REQUEST_KINDS ? sp.kind : "calls";
  return (
    <main className="page max-w-3xl">
      <Link href="/agents" className="text-sm text-brand">← My agents</Link>
      <h1 className="page-title mt-2">Ask our team</h1>
      <p className="page-sub">Tell us what you want done. We build it and give it to you in test mode. You try it free on your own numbers, tell us it is okay, and we make it live.</p>
      <Banner msg={sp.ok} error={sp.error} />

      {s.role === "viewer" ? <p className="mt-6 text-sm text-slate-600">Your role is read-only. Ask your business admin to send a request.</p> : (
        <form action={requestAction} encType="multipart/form-data" className="card mt-6 space-y-4">
          <label className="block"><span className="label">What do you need?</span>
            <select name="kind" className="input" defaultValue={kind}>{Object.entries(REQUEST_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className="block"><span className="label">What should it achieve?</span>
            <textarea name="goal" required minLength={10} maxLength={2000} rows={5} className="input" defaultValue={sp.about ? `About ${sp.about.slice(0, 120)}: ` : ""} placeholder="For example: call parents of new enquiries and book a campus visit on Sunday." /></label>
          <label className="block"><span className="label">Your script, if you have one (optional)</span>
            <textarea name="script" maxLength={12000} rows={5} className="input" placeholder="Paste what the agent should say, or attach a file below." />
            <input type="file" name="file" accept=".pdf,.docx,.txt" className="mt-2 text-sm" aria-label="Script file" /></label>
          <label className="block"><span className="label">What should it note down on each call? (optional)</span>
            <input name="details" maxLength={1000} className="input" placeholder="Class applying for, distance from school, visit date" /></label>
          <label className="block"><span className="label">What do you want to see after the calls? (optional)</span>
            <input name="wants" maxLength={1000} className="input" placeholder="Who to call back first, how many will visit, by area" /></label>
          <label className="block"><span className="label">Phone number we can call you on (optional)</span>
            <input name="phone" inputMode="tel" maxLength={20} className="input" /></label>
          <button className="btn-primary btn-lg">Send request</button>
        </form>)}

      {requests.length > 0 && (
        <section aria-labelledby="sent" className="mt-8">
          <h2 id="sent" className="card-title">Your requests</h2>
          <ul className="mt-3 divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">
            {requests.map(r => (
              <li key={r.id} className="p-4">
                <p className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold text-slate-900">{REQUEST_KINDS[r.kind]}</span>
                  <span className={r.status === "done" ? "badge-green" : r.status === "closed" ? "badge-slate" : "badge-amber"}>{REQUEST_STATUS[r.status]}</span></p>
                <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{r.goal}</p>
                <p className="mt-1 text-xs text-slate-500">{dateTimeIst(r.createdAt)}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
