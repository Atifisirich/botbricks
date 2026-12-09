/** Per-agent settings of the follow-up board, kept in agents.board. Everything is optional; unknown shapes are ignored. */
export interface Split { key: string; label: string; bands?: [label: string, from: number, to: number][] }
export interface Board {
  /** One line: what this dashboard is for. */
  goal?: string;
  /** Which noted answers show on each person's row. Empty = all of them. */
  row: string[];
  eventName?: string;
  /** "feedback": the top numbers are about how many people gave feedback and what is still open, not a funnel to a yes. */
  kind?: "feedback";
  /** The answer (a rating field) averaged on top of a feedback board. */
  ratingKey?: string;
  /** The answer holding the number to send the link to on WhatsApp. When set, the people who said yes get a WhatsApp button. */
  whatsapp?: string;
  /** YYYY-MM-DD, India time. */
  eventDate?: string;
  /** The result that counts as "said yes". */
  yes?: string;
  /** Ticks staff can put on a person, in the order they happen. */
  marks: string[];
  /** A tick that finishes the person: they move to a closed list of the same name. */
  closeMark?: string;
  /** The order of the to-do lists, by result name. */
  order: string[];
  /** Plainer list names, by result name. */
  labels: Record<string, string>;
  /** Plain explanations, by list name as shown. */
  notes: Record<string, { when?: string; todo?: string }>;
  /** "Said yes" broken down by an answer. */
  splits: Split[];
  /** Days the business has to act, by result name. After the end of that day (India time) a person still waiting is overdue. 0 = the day of the call. */
  due: Record<string, number>;
}

const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()) : []);
const record = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export function readBoard(raw: unknown): Board {
  const r = record(raw);
  const marks = strings(r.marks).slice(0, 4), closeMark = text(r.closeMark);
  return {
    kind: r.kind === "feedback" ? "feedback" : undefined, ratingKey: text(r.ratingKey), whatsapp: text(r.whatsapp), goal: text(r.goal), row: strings(r.row).slice(0, 8), eventName: text(r.eventName), eventDate: /^\d{4}-\d{2}-\d{2}$/.test(String(r.eventDate)) ? String(r.eventDate) : undefined, yes: text(r.yes),
    marks, closeMark: closeMark && marks.includes(closeMark) ? closeMark : undefined, order: strings(r.order),
    labels: Object.fromEntries(Object.entries(record(r.labels)).flatMap(([k, v]) => (text(v) ? [[k, text(v)!]] : []))),
    notes: Object.fromEntries(Object.entries(record(r.notes)).map(([k, v]) => [k, { when: text(record(v).when), todo: text(record(v).todo) }])),
    splits: (Array.isArray(r.splits) ? r.splits : []).flatMap((s): Split[] => {
      const x = record(s), key = text(x.key), label = text(x.label);
      if (!key || !label) return [];
      const bands = (Array.isArray(x.bands) ? x.bands : []).flatMap((b): [string, number, number][] =>
        Array.isArray(b) && text(b[0]) && Number.isFinite(b[1]) && Number.isFinite(b[2]) ? [[text(b[0])!, b[1] as number, b[2] as number]] : []);
      return [{ key, label, ...(bands.length ? { bands } : {}) }];
    }).slice(0, 4),
    due: Object.fromEntries(Object.entries(record(r.due)).flatMap(([k, v]) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 60 ? [[k, v]] : [])),
  };
}

/** Whole days late: 0 until the end of the due day in India (the call's day plus `days`), then 1 the next day, and so on. */
export function overdueBy(at: Date | string, days: number, now = new Date()): number {
  const ist = (d: Date) => new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10);
  const dueDay = Date.parse(ist(new Date(at))) + days * 86400000;
  return Math.max(0, Math.round((Date.parse(ist(now)) - dueDay) / 86400000));
}

/** Whole days from today (India) to the date; 0 on the day, negative after it. */
export function daysLeft(date: string, now = new Date()): number {
  const today = new Date(now.getTime() + 330 * 60000).toISOString().slice(0, 10);
  return Math.round((Date.parse(date) - Date.parse(today)) / 86400000);
}

export interface Counted { value: string; count: number }
/** Counts one answer over the given people. Whoever has no answer is shown as "Not known", so the rows add up. */
export function splitCounts(split: Split, answers: (string | undefined)[]): Counted[] {
  const counts = new Map<string, number>((split.bands ?? []).map(b => [b[0], 0]));
  for (const a of answers) {
    const n = a === undefined ? NaN : Number.parseFloat(a);
    const value = !a ? "Not known" : split.bands ? split.bands.find(b => n >= b[1] && n <= b[2])?.[0] ?? "Other" : a;
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  const rows = [...counts].map(([value, count]) => ({ value, count }));
  return [...rows.filter(r => r.value !== "Not known"), ...rows.filter(r => r.value === "Not known")];
}

/** What is wrong between a dashboard design and the agent it belongs to, in plain words. Empty when they match. */
export function boardProblems(b: Board, outcomes: string[], answerKeys: string[]): string[] {
  const out: string[] = [], keys = new Set(answerKeys), has = new Set(outcomes);
  for (const o of b.order) if (!has.has(o)) out.push(`The list "${b.labels[o] || o}" is for a result the agent no longer has.`);
  if (b.yes && !has.has(b.yes)) out.push(`"Said yes" points to "${b.yes}", which the agent no longer has.`);
  for (const s of b.splits) if (s.key && !keys.has(s.key)) out.push(`The chart "${s.label}" needs an answer the agent no longer notes.`);
  for (const k of b.row) if (!keys.has(k)) out.push("A person's row shows an answer the agent no longer notes.");
  return [...new Set(out)];
}

export interface SampleAnswer { key: string; label: string; type?: string; options?: string[] }
export interface SamplePerson { name: string; result: string; values: Record<string, string> }
/** Made-up people so a dashboard can be judged before any call: every list gets at least one. */
export function samplePeople(lists: string[], answers: SampleAnswer[]): SamplePerson[] {
  const n = Math.max(8, lists.length);
  return Array.from({ length: n }, (_, i) => ({
    name: `Sample person ${i + 1}`, result: lists.length ? lists[i % lists.length]! : "",
    values: Object.fromEntries(answers.map(a => [a.key,
      a.type === "choice" && a.options?.length ? a.options[(i * 2 + 1) % a.options.length]! : a.type === "yes_no" ? (i % 3 ? "Yes" : "No") : a.type === "rating" ? String(1 + ((i * 2) % 5)) : a.type === "number" ? String(2 + i) : "A short sample answer"])),
  }));
}
