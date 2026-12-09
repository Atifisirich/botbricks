import Link from "next/link";
import { dateTimeIst } from "@/lib/billing/format";
import type { TestCall } from "@/lib/studio";
import { MAX_TEST_NUMBERS, type TestNumber } from "@/lib/testing";
import { testNumberAction } from "@/app/studio/actions";

const STATUS: Record<string, string> = { completed: "Answered", no_answer: "Not answered", busy: "Busy", voicemail: "Voicemail", failed: "Failed", queued: "Calling", in_progress: "Talking now" };

/** The numbers free test calls may ring. */
export function TestNumbers({ numbers, back, canEdit }: { numbers: TestNumber[]; back: string; canEdit: boolean }) {
  return (
    <div>
      {numbers.length > 0 && <ul className="divide-y divide-slate-100 text-sm">{numbers.map(n => (
        <li key={n.phone} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
          <span>{n.name}, <span className="tabular-nums">{n.phone}</span></span>
          {canEdit && <form action={testNumberAction}><input type="hidden" name="back" value={back} /><input type="hidden" name="remove" value={n.phone} /><button className="text-red-700 hover:underline">Remove</button></form>}
        </li>))}</ul>}
      {canEdit && numbers.length < MAX_TEST_NUMBERS && (
        <form action={testNumberAction} className="mt-2 flex flex-wrap items-end gap-2">
          <input type="hidden" name="back" value={back} />
          <label className="min-w-[10rem] flex-1"><span className="label">Whose number</span><input name="name" required maxLength={80} className="input" placeholder="Mrs. Rao" /></label>
          <label className="min-w-[10rem] flex-1"><span className="label">Mobile number</span><input name="phone" required inputMode="tel" maxLength={20} className="input" placeholder="98765 43210" /></label>
          <button className="btn-secondary">Add number</button>
        </form>)}
      <p className="mt-1 text-xs text-slate-500">Up to {MAX_TEST_NUMBERS} numbers.</p>
    </div>
  );
}

export function TestCallList({ calls }: { calls: TestCall[] }) {
  if (!calls.length) return <p className="text-sm text-slate-600">No test calls yet.</p>;
  return (
    <ul className="space-y-2">{calls.map(c => (
      <li key={c.id} className="rounded-xl bg-slate-50 p-3 text-sm">
        <p className="flex flex-wrap items-center justify-between gap-2">
          <span><b>{c.name ?? "Test call"}</b>, {dateTimeIst(c.at)}, {STATUS[c.status] ?? c.status}{c.outcome ? `: ${c.outcome}` : ""}</span>
          <Link href={`/results/call/${c.id}`} className="font-medium text-brand hover:underline">Read what was said</Link>
        </p>
        {c.hasRecording && <audio controls preload="none" src={`/api/recordings/${c.id}`} className="mt-2 w-full"><a href={`/api/recordings/${c.id}`}>Play recording</a></audio>}
      </li>))}</ul>
  );
}
