import { GROUPS, MAX_CALLS, overdueDays, type Bucket, type Person } from "@/lib/dashboards/buckets";
import { daysLeft, splitCounts, type Board } from "@/lib/dashboards/board";
import { UNCLEAR, type ResultRule } from "@botbricks/channels";

const NOT_PICKED = new Set(["new", "waiting", "unreached", "voicemail"]);
const NO_ANSWER = new Set(["new", "waiting", "unreached", "voicemail", "silent", `o:${UNCLEAR}`]);
const saidYes = (board: Board, p: Person) => !!board.yes && (p.bucket === `o:${board.yes}` || (p.marks.length > 0 && p.bucket !== "dnc"));

/** From "called" to the last tick, so it is clear where people drop off. */
export function Summary({ board, people }: { board: Board; people: Person[] }) {
  const count = (f: (p: Person) => boolean) => people.filter(f).length;
  // Plain steps, each a subset of the one before: in the list, called, answered the phone, interested, then the staff ticks.
  const steps: [string, number][] = [
    ["In the list", people.length],
    ["Called", count(p => p.calls > 0)],
    ["Answered the phone", count(p => p.calls > 0 && !NOT_PICKED.has(p.bucket))],
    ...(board.yes ? [["Interested", count(p => saidYes(board, p))] as [string, number]] : []),
    ...board.marks.map(m => [m, count(p => p.marks.includes(m))] as [string, number]),
    ["Still to call", count(p => p.calls === 0 || p.queued)],
  ];
  if (board.kind === "feedback") return <FeedbackSummary board={board} people={people} />;
  const left = board.eventDate ? daysLeft(board.eventDate) : null;
  const event = board.eventName ?? "the date";
  return (
    <section aria-label="Summary" className="mb-4 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-soft">
      {left !== null && <p className="mb-3 font-semibold">{left > 0 ? `${left} ${left === 1 ? "day" : "days"} left to ${event}` : left === 0 ? `Today is ${event}` : `The day of ${event} has passed`}</p>}
      <ol className="grid grid-cols-3 gap-3 sm:grid-cols-[repeat(auto-fit,minmax(6rem,1fr))]">
        {steps.map(([label, n]) => (
          <li key={label} className="min-w-0"><span className="block text-2xl font-semibold tabular-nums">{n}</span><span className="block text-xs leading-snug text-slate-600">{label}</span></li>))}
      </ol>
    </section>
  );
}

/** For a feedback call: who answered, how happy they are, and what the school still has to do. */
function FeedbackSummary({ board, people }: { board: Board; people: Person[] }) {
  const reached = people.filter(p => p.calls > 0 && !NOT_PICKED.has(p.bucket));
  const gave = reached.filter(p => !NO_ANSWER.has(p.bucket) && p.bucket !== "dnc");
  const ratings = board.ratingKey ? gave.map(p => Number(p.values[board.ratingKey!])).filter(n => Number.isFinite(n) && n >= 1 && n <= 5) : [];
  const waiting = people.filter(p => !p.actioned && p.bucket.startsWith("o:") && p.bucket !== `o:${UNCLEAR}` && board.due[p.bucket.slice(2)] !== undefined);
  const late = waiting.filter(p => overdueDays(p, board) > 0).length;
  const check = people.filter(p => p.bucket === `o:${UNCLEAR}`).length;
  const steps: [string, string][] = [
    ["Parents called", String(people.filter(p => p.calls > 0).length)],
    ["Gave feedback", String(gave.length)],
    ...(ratings.length ? [["Average rating (out of 5)", (ratings.reduce((a, b) => a + b, 0) / ratings.length).toFixed(1)] as [string, string]] : []),
    ["Waiting for the school", String(waiting.length)],
    ["Late", String(late)],
    ...(check ? [["Please listen (unclear)", String(check)] as [string, string]] : []),
  ];
  return (
    <section aria-label="Summary" className="mb-4 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-soft">
      <ol className="grid grid-cols-3 gap-3 sm:grid-cols-[repeat(auto-fit,minmax(6rem,1fr))]">
        {steps.map(([label, n]) => (
          <li key={label} className="min-w-0"><span className={`block text-2xl font-semibold tabular-nums ${label === "Late" && n !== "0" ? "text-red-700" : ""}`}>{n}</span><span className="block text-xs leading-snug text-slate-600">{label}</span></li>))}
      </ol>
    </section>
  );
}

/** "Said yes", broken down by an answer such as campus or class. */
export function Splits({ board, people }: { board: Board; people: Person[] }) {
  const yes = people.filter(p => saidYes(board, p));
  if (!board.splits.length || !yes.length) return null;
  return (
    <section aria-label="Who said yes" className="mb-4">
      <h2 className="mb-2 text-lg font-semibold">Who said yes <span className="font-normal text-slate-500">({yes.length})</span></h2>
      <div className="grid gap-3 sm:grid-cols-2">
        {board.splits.map(s => (
          <div key={s.key} className="min-w-0 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-soft">
            <h3 className="text-sm font-semibold text-slate-700">By {s.label.toLowerCase()}</h3>
            <ul className="mt-2 space-y-2">
              {splitCounts(s, yes.map(p => p.values[s.key])).map(r => (
                <li key={r.value} className="text-sm">
                  <span className="flex justify-between gap-3"><span className="min-w-0 break-words">{r.value}</span><span className="tabular-nums">{r.count}</span></span>
                  <span aria-hidden className="mt-1 block h-1.5 rounded bg-slate-100"><span className="block h-1.5 rounded bg-brand" style={{ width: `${Math.round((r.count / yes.length) * 100)}%` }} /></span>
                </li>))}
            </ul>
          </div>))}
      </div>
    </section>
  );
}

/** Plain words for how a list is filled and what to do with it. */
export function listNote(board: Board, rules: Record<string, ResultRule>, b: Pick<Bucket, "key" | "label" | "hint" | "group">): { when: string; todo: string } {
  const note = board.notes[b.label];
  const rule = b.key.startsWith("o:") ? rules[b.key.slice(2)] : undefined;
  return {
    when: note?.when ?? (rule?.when ? `${rule.when}${rule.notWhen ? ` Not when: ${rule.notWhen}` : ""}` : b.hint ?? "The call ended with this result."),
    todo: note?.todo ?? (b.group === "act" ? "Contact them, then mark done." : b.group === "open" ? (b.key === "waiting" || b.key === "new" ? "Wait for the call." : "Call again.") : "Nothing to do."),
  };
}

/** "How are people sorted?" in everyday words. */
export function Guide({ board, rules, buckets }: { board: Board; rules: Record<string, ResultRule>; buckets: Bucket[] }) {
  return (
    <details className="mb-4 rounded-2xl border border-slate-200/80 bg-white shadow-soft">
      <summary className="cursor-pointer p-4 text-sm font-semibold text-brand">How are people sorted into these lists?</summary>
      <div className="border-t border-slate-100 p-4 text-sm">
        <p className="text-slate-700">After each call, what the person said decides which list they go into. The list tells you what to do.</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-slate-700">
          <li><b>One person, one list.</b> Nobody is counted twice.</li>
          <li><b>No guessing.</b> A result counts only if the person actually said it. &quot;Hello&quot; or &quot;hmm&quot; is not a yes.</li>
          <li><b>&quot;Do not call&quot; beats everything</b>, even an earlier yes.</li>
          <li><b>The latest clear answer wins.</b> A later missed call does not erase it.</li>
          <li><b>Call again</b> works on lists with no clear answer, up to {MAX_CALLS} calls per person.</li>
          <li>If a result looks wrong, listen to the call and press <b>Wrong result?</b> to correct it.</li>
        </ul>
        {GROUPS.map(g => {
          const mine = buckets.filter(b => b.group === g.key);
          return mine.length === 0 ? null : (
            <div key={g.key} className="mt-4">
              <h3 className="font-semibold">{g.key === "act" ? "You need to act" : g.title}</h3>
              <dl className="mt-1 divide-y divide-slate-100">
                {mine.map(b => {
                  const n = listNote(board, rules, b);
                  return (
                    <div key={b.key} className="grid gap-x-4 py-2 sm:grid-cols-[9rem_1fr]">
                      <dt className="font-medium">{b.label}</dt>
                      <dd className="text-slate-700">{n.when} <span className="text-slate-500">What to do: {n.todo}</span></dd>
                    </div>);
                })}
              </dl>
            </div>);
        })}
      </div>
    </details>
  );
}
