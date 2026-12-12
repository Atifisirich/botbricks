import type { CallStats } from "@/lib/dashboards/call-stats";

const when = (d: Date) => new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/**
 * Every call the campaign made, once: first calls, automatic retries, call-backs the person asked for, and calls made again by
 * hand. Then, for retries and call-backs, how many were due, done and still waiting.
 */
export function CallsMade({ s }: { s: CallStats }) {
  if (!s.totalCalls) return null;
  const rows: [string, number, string][] = [
    ["First calls", s.firstCalls, "One per person: everyone called at least once"],
    ["Automatic retries", s.repeat.retryUnanswered, "Called again because the last call was not answered"],
    ["Call-backs", s.repeat.callback, "Called back at the time the person asked for"],
    ...(s.repeat.again ? [["Called again by hand", s.repeat.again, "Your team pressed Call again"] as [string, number, string]] : []),
  ];
  return (
    <section aria-label="Calls made" className="mb-4 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-soft">
      <h2 className="font-semibold">{s.totalCalls} calls made to {s.called} of {s.contacts} people</h2>
      <p className="text-xs text-slate-500">{s.minutes} minutes on the phone in all. More calls than people because some were called more than once.</p>
      <table className="mt-3 w-full text-sm">
        <tbody>
          {rows.map(([label, n, hint]) => (
            <tr key={label} className="border-t border-slate-100">
              <td className="py-1.5 pr-3"><span className="font-medium">{label}</span><span className="block text-xs text-slate-500">{hint}</span></td>
              <td className="py-1.5 text-right text-lg font-semibold tabular-nums">{n}</td>
            </tr>))}
          <tr className="border-t-2 border-slate-200"><td className="py-1.5 font-semibold">Total calls</td><td className="py-1.5 text-right text-lg font-semibold tabular-nums">{s.totalCalls}</td></tr>
        </tbody>
      </table>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-slate-100 p-3">
          <h3 className="text-sm font-medium">Not answered the first time: {s.retries.due} people</h3>
          <ul className="mt-1 space-y-0.5 text-sm">
            <li className="flex justify-between"><span>Called again</span><span className="tabular-nums">{s.retries.done}</span></li>
            <li className="flex justify-between"><span>Waiting to be called again</span><span className="tabular-nums">{s.retries.waiting}</span></li>
            <li className="flex justify-between"><span>Not called again <span className="text-xs text-slate-500">(voicemail, a failed call, or the try limit)</span></span><span className="tabular-nums">{s.retries.stopped}</span></li>
          </ul>
        </div>
        <div className="rounded-xl border border-slate-100 p-3">
          <h3 className="text-sm font-medium">Asked to be called back: {s.callbacks.asked} people</h3>
          <ul className="mt-1 space-y-0.5 text-sm">
            <li className="flex justify-between"><span>Called back</span><span className="tabular-nums">{s.callbacks.done}</span></li>
            <li className="flex justify-between"><span>Booked, still to call{s.callbacks.nextAt ? ` (next ${when(s.callbacks.nextAt)})` : ""}</span><span className="tabular-nums">{s.callbacks.booked}</span></li>
            <li className="flex justify-between"><span>Not booked <span className="text-xs text-slate-500">(no time given, or try limit): call them yourself</span></span><span className="tabular-nums">{s.callbacks.notBooked}</span></li>
          </ul>
        </div>
      </div>
      {s.callbackLog.length > 0 && <CallbackLog rows={s.callbackLog} />}
    </section>
  );
}

/** Each call-back, so you can check it was made at the time the person asked for. */
export function CallbackLog({ rows, open = false }: { rows: CallStats["callbackLog"]; open?: boolean }) {
  const cell = "border-b border-slate-100 py-1.5 pr-3 align-top";
  return (
    <details className="mt-4" open={open}>
      <summary className="cursor-pointer text-sm font-semibold text-brand">Call-back log ({rows.length}): when each was asked for and when it was made</summary>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead><tr className="text-left text-xs uppercase tracking-wide text-slate-500">
            <th className="py-1.5 pr-3">Person</th><th className="py-1.5 pr-3">Asked on</th><th className="py-1.5 pr-3">Time they said</th><th className="py-1.5 pr-3">Called back</th><th className="py-1.5 pr-3">Result</th>
          </tr></thead>
          <tbody>{rows.map((r, i) => (
            <tr key={i}>
              <td className={cell}>{r.name}<span className="block text-xs text-slate-500">{r.phone}</span></td>
              <td className={cell}>{when(r.askedAt)}</td>
              <td className={cell}>{r.said ?? <span className="text-slate-400">not given</span>}</td>
              <td className={cell}>{r.calledAt ? when(r.calledAt) : r.bookedFor ? <span className="text-amber-700">Booked for {when(r.bookedFor)}</span> : <span className="text-red-700">Not booked: call yourself</span>}</td>
              <td className={cell}>{r.result ?? "-"}</td>
            </tr>))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
