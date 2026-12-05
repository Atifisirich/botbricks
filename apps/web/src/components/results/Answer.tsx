/** Shared, presentational pieces for call results: one answer, the outcome pill, the call status in words. Server-safe. */
import { formatFieldValue } from "@/lib/results/pivot";

const YES = new Set(["yes", "true", "y", "1"]), NO = new Set(["no", "false", "n", "0"]);

export function isAnswered(v: unknown) { return !(v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0)); }

/** "2026-12-10" -> "Thu, 10 Dec 2026"; anything else unchanged. */
export function prettyDate(v: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v.trim());
  if (!m) return v;
  const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!));
  return d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/** One collected answer, formatted for reading at a glance. `size="lg"` for the call report tiles, `sm` for table cells. */
export function AnswerValue({ type, value, size = "sm" }: { type: string; value: unknown; size?: "sm" | "lg" }) {
  if (!isAnswered(value)) return <span className={`text-slate-400 ${size === "lg" ? "text-base" : "text-xs"}`}>Not answered</span>;
  if (type === "yes_no") {
    const s = String(value).trim().toLowerCase();
    const yes = YES.has(s), no = NO.has(s);
    if (yes || no) return (
      <span className={`inline-flex items-center gap-1.5 rounded-full font-semibold ${size === "lg" ? "px-3 py-1 text-base" : "px-2 py-0.5 text-xs"} ${yes ? "bg-green-100 text-green-800" : "bg-slate-100 text-slate-700"}`}>
        <svg aria-hidden viewBox="0 0 16 16" className={size === "lg" ? "h-4 w-4" : "h-3 w-3"} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          {yes ? <path d="M3.5 8.5l3 3 6-7" /> : <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />}
        </svg>{yes ? "Yes" : "No"}</span>);
  }
  let text = formatFieldValue(type, value);
  if (type === "date") text = prettyDate(text);
  if (type === "rating") text = `${text} / 5`;
  return <span className={size === "lg" ? "text-lg font-semibold leading-snug text-slate-900" : "font-medium text-slate-900"}>{text}</span>;
}

const STATUS_WORDS: Record<string, string> = { completed: "Answered", no_answer: "No answer", busy: "Busy", voicemail: "Voicemail", failed: "Call failed", in_progress: "On the call", queued: "Waiting to dial" };
export const statusWords = (s: string) => STATUS_WORDS[s] ?? s.replace(/_/g, " ");

/** What happened, in one pill: the agent's outcome when the call connected, else why it did not. Colour follows the caller's mood. */
export function OutcomePill({ outcome, status, sentiment, size = "sm" }: { outcome: string | null; status: string; sentiment?: number | null; size?: "sm" | "lg" }) {
  const connected = status === "completed";
  const text = connected ? (outcome ?? "Answered") : statusWords(status);
  const tone = !connected ? (status === "in_progress" || status === "queued" ? "bg-blue-50 text-blue-800 ring-blue-200" : "bg-amber-50 text-amber-800 ring-amber-200")
    : sentiment != null && sentiment <= -0.3 ? "bg-red-50 text-red-800 ring-red-200"
    : outcome ? "bg-brand-50 text-brand-800 ring-brand-200" : "bg-slate-50 text-slate-700 ring-slate-200";
  return <span className={`inline-flex items-center rounded-full font-semibold ring-1 ring-inset ${size === "lg" ? "px-3.5 py-1.5 text-sm" : "px-2.5 py-0.5 text-xs"} ${tone}`}>{text}</span>;
}

export function moodWord(s: number | null | undefined) {
  if (s == null) return null;
  return s >= 0.3 ? "Happy" : s <= -0.3 ? "Unhappy" : "Neutral";
}
