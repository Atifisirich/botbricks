import { branchCond, type BranchIds } from "../auth/branch";
import type { Q } from "../campaigns/common";
import { getFields } from "../results/queries";
import { toCsv } from "../results/pivot";

/**
 * A campaign's people, sorted into buckets. One person sits in exactly one bucket, whatever the number of calls,
 * so the bucket counts always add up to the size of the list.
 * The caller has already checked that the member may see the campaign.
 */
export type GroupKey = "act" | "no" | "open";
export const GROUPS: { key: GroupKey; title: string; hint: string }[] = [
  { key: "act", title: "Follow up", hint: "They answered and are waiting for you" },
  { key: "no", title: "Closed", hint: "No follow-up needed" },
  { key: "open", title: "No answer yet", hint: "We have not heard from them" },
];
export interface Bucket { key: string; label: string; group: GroupKey; hint?: string; count: number }

const DNC = /do.?not.?(call|contact)|opt(ed)?.?out/i;
const SAYS_NO = /not.?interested|no eligible|not eligible|wrong number|declin|refus/i;
const FIXED: Record<string, Omit<Bucket, "count" | "key">> = {
  dnc: { label: "Do not call", group: "no", hint: "Asked us to stop" },
  silent: { label: "Picked up, no result", group: "open", hint: "Hung up early or gave no clear answer" },
  waiting: { label: "Will be called again", group: "open", hint: "Not reached, another try is due" },
  unreached: { label: "Could not reach", group: "open", hint: "All tries used" },
  new: { label: "Not called yet", group: "open" },
};
const outcomeKey = (outcome: string) => `o:${outcome}`;
const outcomeBucket = (outcome: string) => ({ key: outcomeKey(outcome), label: outcome, group: (SAYS_NO.test(outcome) ? "no" : "act") as GroupKey });

export interface PersonCall { id: string; status: string; outcome: string | null; summary: string | null; at: Date; actioned: boolean; tickable: boolean; values: Record<string, unknown> }

/** `calls` newest first. Returns the person's bucket and the call that explains it. */
export function placePerson(queueStatus: string, calls: PersonCall[]): { bucket: string; call: PersonCall | null } {
  const stop = calls.find(c => c.outcome && DNC.test(c.outcome));
  if (stop || queueStatus === "skipped_dnc") return { bucket: "dnc", call: stop ?? calls[0] ?? null };
  // The latest real answer counts: a later unanswered retry must not hide what they already told us.
  const said = calls.find(c => c.status === "completed" && c.outcome && c.outcome !== "voicemail");
  if (said) return { bucket: outcomeKey(said.outcome!), call: said };
  const picked = calls.find(c => c.status === "completed");
  if (picked) return { bucket: "silent", call: picked };
  const last = calls[0] ?? null;
  if (queueStatus === "done") return { bucket: last ? "unreached" : "new", call: last };
  return { bucket: last ? "waiting" : "new", call: last };
}

export interface Person {
  contactId: string; name: string; phone: string; details: Record<string, string>; bucket: string;
  calls: number; lastCallAt: Date | null; callId: string | null; summary: string | null;
  answers: { label: string; value: string }[]; actioned: boolean; tickable: boolean; onDncList: boolean;
}
/** A column from the uploaded sheet that is worth filtering by (a few repeating values, e.g. branch or class). */
export interface Facet { key: string; label: string; options: string[] }

const MAX_OPTIONS = 30;
// "2 and 6" means this family belongs under class 2 and under class 6.
const tokens = (v: string) => v.split(/\s*(?:,|&|\/|\band\b)\s*/i).map(s => s.trim()).filter(Boolean);
const titleCase = (s: string) => s.replace(/[_-]+/g, " ").replace(/^./, c => c.toUpperCase());
const show = (v: unknown) => v === true ? "Yes" : v === false ? "No" : String(v);

function facetsOf(people: Person[]): Facet[] {
  const seen = new Map<string, Set<string>>();
  for (const p of people) for (const [k, v] of Object.entries(p.details)) {
    const set = seen.get(k) ?? seen.set(k, new Set()).get(k)!;
    if (set.size <= MAX_OPTIONS) for (const t of tokens(v)) set.add(t);
  }
  // Names and other mostly-unique columns would make useless filters.
  return [...seen].filter(([key, set]) => !/name/i.test(key) && set.size >= 2 && set.size <= MAX_OPTIONS && set.size <= Math.max(3, people.length / 2))
    .map(([key, set]) => ({ key, label: titleCase(key), options: [...set].sort((a, b) => a.localeCompare(b, "en", { numeric: true })) }));
}

export async function loadPeople(db: Q, tenantId: string, c: { id: string; agent_id: string }, branchIds?: BranchIds): Promise<{ people: Person[]; buckets: Bucket[]; facets: Facet[] }> {
  const queue = (await db.query(`select cc.id, cc.status, cc.contact_id, ct.name, ct.phone, ct.custom,
      exists (select 1 from dnc_entries d where d.tenant_id=$2 and d.phone=ct.phone) as on_dnc
    from campaign_contacts cc join contacts ct on ct.id=cc.contact_id and ct.tenant_id=$2
    where cc.campaign_id=$1 and cc.tenant_id=$2 order by ct.name, cc.id`, [c.id, tenantId])).rows;

  const params: unknown[] = [c.id, tenantId];
  const scope = branchCond(branchIds, "coalesce(v.branch_id, (select a.branch_id from agents a where a.id=v.agent_id))", params);
  const rows = (await db.query(`select v.id, v.campaign_contact_id, v.status::text as status, v.outcome, v.summary, coalesce(v.started_at, v.created_at) as at,
      coalesce(er.actioned,false) as actioned, er.conversation_id is not null as tickable, coalesce(er."values",'{}'::jsonb) as values
    from conversations v left join extracted_results er on er.conversation_id=v.id and er.tenant_id=$2
    where v.campaign_id=$1 and v.tenant_id=$2 and ${scope} order by v.created_at desc, v.id desc`, params)).rows;
  const callsBy = new Map<string, PersonCall[]>();
  for (const r of rows) (callsBy.get(r.campaign_contact_id) ?? callsBy.set(r.campaign_contact_id, []).get(r.campaign_contact_id)!).push(r as PersonCall);

  const fields = await getFields(db, tenantId, c.agent_id);
  const people: Person[] = queue.map(q => {
    const calls = callsBy.get(q.id) ?? [];
    const { bucket, call } = placePerson(q.status, calls);
    // Answers can come from different calls; the newest one wins.
    const values: Record<string, unknown> = {};
    for (const k of [...calls].reverse()) for (const [key, v] of Object.entries(k.values ?? {})) if (v !== null && v !== "") values[key] = v;
    return {
      contactId: q.contact_id, name: q.name, phone: q.phone,
      details: Object.fromEntries(Object.entries(q.custom ?? {}).map(([k, v]) => [k, String(v ?? "").trim()]).filter(([, v]) => v)),
      bucket, calls: calls.length, lastCallAt: calls[0]?.at ?? null, callId: call?.id ?? null, summary: call?.summary ?? null,
      answers: fields.filter(f => f.key in values).map(f => ({ label: f.label, value: show(values[f.key]) })),
      actioned: call?.actioned ?? false, tickable: call?.tickable ?? false, onDncList: q.on_dnc,
    };
  });

  const config = (await db.query(`select v.config from agents a join agent_versions v on v.agent_id=a.id and v.version=a.current_version
    where a.id=$1 and a.tenant_id=$2`, [c.agent_id, tenantId])).rows[0]?.config;
  const outcomes = [...(Array.isArray(config?.outcomes) ? (config.outcomes as string[]) : []),
    ...people.filter(p => p.bucket.startsWith("o:")).map(p => p.bucket.slice(2))];
  const defs = new Map<string, Omit<Bucket, "count">>();
  for (const o of outcomes) if (!DNC.test(o)) defs.set(outcomeKey(o), outcomeBucket(o));
  for (const [key, b] of Object.entries(FIXED)) defs.set(key, { key, ...b });
  const buckets = [...defs.values()].map(b => ({ ...b, count: people.filter(p => p.bucket === b.key).length }));
  return { people, buckets, facets: facetsOf(people) };
}

export interface PeopleFilter { bucket?: string; q?: string; follow?: "open" | "done"; details: Record<string, string> }

/** Reads the filters from a page address. Sheet columns use the "f_" prefix. */
export function readFilter(sp: Record<string, string | string[] | undefined>): PeopleFilter {
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : (sp[k] as string | undefined))?.trim() || undefined;
  const follow = one("follow");
  const details: Record<string, string> = {};
  for (const k of Object.keys(sp)) if (k.startsWith("f_") && one(k)) details[k.slice(2)] = one(k)!;
  return { bucket: one("bucket"), q: one("q"), follow: follow === "open" || follow === "done" ? follow : undefined, details };
}

export function filterQuery(f: PeopleFilter, extra: Record<string, string | undefined> = {}): string {
  const u = new URLSearchParams();
  const all = { bucket: f.bucket, q: f.q, follow: f.follow, ...Object.fromEntries(Object.entries(f.details).map(([k, v]) => [`f_${k}`, v])), ...extra };
  for (const [k, v] of Object.entries(all)) if (v) u.set(k, v);
  const s = u.toString();
  return s ? `?${s}` : "";
}

/** Everything except the bucket, so the bucket counts follow the other filters. "group:act" picks a whole group. */
export function applyFilter(people: Person[], f: Omit<PeopleFilter, "bucket">): Person[] {
  const q = f.q?.toLowerCase(), digits = q?.replace(/\D/g, "");
  return people.filter(p =>
    (!q || p.name.toLowerCase().includes(q) || (!!digits && digits.length >= 3 && p.phone.includes(digits)) || !!p.summary?.toLowerCase().includes(q))
    && (!f.follow || (p.callId !== null && (f.follow === "done") === p.actioned))
    && Object.entries(f.details).every(([k, v]) => tokens(p.details[k] ?? "").includes(v)));
}

export function inBucket(people: Person[], buckets: Bucket[], bucket: string | undefined): Person[] {
  if (!bucket) return people;
  if (!bucket.startsWith("group:")) return people.filter(p => p.bucket === bucket);
  const keys = new Set(buckets.filter(b => `group:${b.group}` === bucket).map(b => b.key));
  return people.filter(p => keys.has(p.bucket));
}

export function peopleCsv(people: Person[], buckets: Bucket[], facets: Facet[]): string {
  const columns = [...new Set(people.flatMap(p => Object.keys(p.details)))];
  const answers = [...new Set(people.flatMap(p => p.answers.map(a => a.label)))];
  const label = new Map(buckets.map(b => [b.key, b.label]));
  const named = new Map(facets.map(f => [f.key, f.label]));
  return toCsv({
    header: ["Name", "Phone", ...columns.map(c => named.get(c) ?? titleCase(c)), "Result", "What was said", ...answers, "Calls", "Last call (IST)", "Followed up", "On do-not-call list"],
    body: people.map(p => [
      p.name, p.phone, ...columns.map(c => p.details[c] ?? ""), label.get(p.bucket) ?? p.bucket, p.summary ?? "",
      ...answers.map(a => p.answers.find(x => x.label === a)?.value ?? ""), String(p.calls),
      p.lastCallAt ? new Date(p.lastCallAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "", p.actioned ? "Yes" : "No", p.onDncList ? "Yes" : "",
    ]),
  });
}
