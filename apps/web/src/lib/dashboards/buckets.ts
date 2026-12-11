import { ruleFor, UNCLEAR, type ResultRule } from "@botbricks/channels";
import { toEnglishLetters } from "./translit";
import { actRank, chartsFor, type Chart } from "../agents/constants";
import { branchAllowed, branchCond, type BranchIds } from "../auth/branch";
import { assertWrite, audit, isUuid, UserError, type Ctx, type Db, type Q } from "../campaigns/common";
import { getFields } from "../results/queries";
import { toCsv } from "../results/pivot";
import { overdueBy, readBoard, type Board } from "./board";

/**
 * A campaign's people, sorted into buckets. One person sits in exactly one bucket, whatever the number of calls,
 * so the bucket counts always add up to the size of the list.
 * The caller has already checked that the member may see the campaign.
 */
export type GroupKey = "act" | "no" | "open";
export const GROUPS: { key: GroupKey; title: string; hint: string }[] = [
  { key: "act", title: "Follow up", hint: "They answered and are waiting for you" },
  { key: "no", title: "Closed", hint: "No follow-up needed" },
  { key: "open", title: "Still no answer", hint: "We do not have an answer from them yet" },
];
export interface Bucket { key: string; label: string; group: GroupKey; hint?: string; count: number }

const DNC = /do.?not.?(call|contact)|opt(ed)?.?out/i;
/** The agent's fixed lines for silence ("are you still there?", the goodbye after it): not what made someone hang up. */
const CANNED = ["Hello, are you still there?", "हेलो, क्या आप सुन रहे हैं?", "హలో, మీరు వింటున్నారా?", "Thank you for your time. Goodbye.", "आपके समय के लिए धन्यवाद। नमस्ते।", "మీ సమయానికి ధన్యవాదాలు. నమస్కారం.", "…"];
const UNCLEAR_BUCKET = { label: "Check", group: "open" as GroupKey, hint: "They talked, but the answer is not clear. Listen to the call." };
/** Lists that can be called again: no clear answer yet. */
export const RECALL_KEYS = ["unreached", "silent", `o:${UNCLEAR}`, "voicemail"];
/** Never more calls than this to one person in a campaign. */
export const MAX_CALLS = 3;
export const canRecall = (p: Person) => RECALL_KEYS.includes(p.bucket) && !p.onDncList && !p.queued && p.calls < MAX_CALLS;
const FIXED: Record<string, Omit<Bucket, "count" | "key">> = {
  dnc: { label: "Do not call", group: "no", hint: "Asked us to stop" },
  silent: { label: "Cut early", group: "open", hint: "Picked up, then cut the call without answering" },
  waiting: { label: "Will be called again", group: "open", hint: "Not reached, another try is due" },
  unreached: { label: "Not reached", group: "open", hint: "No answer, busy, or the call failed" },
  voicemail: { label: "Voicemail", group: "open", hint: "An answering machine or voicemail picked up, not a person" },
  new: { label: "Not called yet", group: "open" },
};
const outcomeKey = (outcome: string) => `o:${outcome}`;
/** The business's own rule decides whether there is still something to do; without one, the result's name does. */
const outcomeBucket = (outcome: string, rules?: Record<string, ResultRule>) => outcome === UNCLEAR
  ? { key: outcomeKey(outcome), ...UNCLEAR_BUCKET }
  : { key: outcomeKey(outcome), label: outcome, group: (ruleFor(outcome, rules).group === "closed" ? "no" : "act") as GroupKey };

const stem = (s: string) => s.toLowerCase().split(/\s+[-–—]\s+|[(:]/)[0]!.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Older calls were saved under earlier wording ("Interested – link sent"): count them under today's name for it. */
export function currentName(outcome: string, current: string[]): string {
  if (outcome === UNCLEAR || current.includes(outcome)) return outcome;
  const same = current.filter(c => stem(c) === stem(outcome));
  return same.length === 1 ? same[0]! : outcome;
}

export interface PersonCall { id: string; status: string; outcome: string | null; summary: string | null; at: Date; actioned: boolean; tickable: boolean; values: Record<string, unknown>;
  /** From the transcript: how often the person spoke, how often the agent had to ask "are you there?", and the agent's last real line. */
  uturns?: number; still?: number; lastAgent?: string | null }

/** Why a call was cut early, read from what was said. */
export type CutKind = "greeting" | "unheard" | "after";
export function cutReason(call: Pick<PersonCall, "uturns" | "still" | "lastAgent"> | null): { kind: CutKind; line: string | null; text: string } | null {
  if (!call || call.uturns === undefined || call.uturns === null) return null;
  if (!call.uturns && !call.still) return { kind: "greeting", line: null, text: "Said nothing and hung up during the greeting" };
  if (!call.uturns) return { kind: "unheard", line: null, text: "Stayed on the line, but the agent heard nothing from them. Listen to the call." };
  // In English letters: most people reading the dashboard cannot read Telugu or Hindi script.
  const line = toEnglishLetters((call.lastAgent ?? "").replace(/\s+/g, " ").trim().replace(/…$/, ""));
  return { kind: "after", line: line || null, text: line ? `Hung up after the agent said: "${line.length > 110 ? `${line.slice(0, 110)}…` : line}"` : "Hung up during the call" };
}

/** `calls` newest first. Returns the person's bucket and the call that explains it. */
export function placePerson(queueStatus: string, calls: PersonCall[], closedByTick = false): { bucket: string; call: PersonCall | null } {
  const stop = calls.find(c => c.outcome && DNC.test(c.outcome));
  if (stop || queueStatus === "skipped_dnc") return { bucket: "dnc", call: stop ?? calls[0] ?? null };
  // The latest real answer counts: a later unanswered retry must not hide what they already told us.
  const said = calls.find(c => c.status === "completed" && c.outcome && c.outcome !== "voicemail");
  if (closedByTick) return { bucket: "marked", call: said ?? calls[0] ?? null };
  const queued = queueStatus === "pending" || queueStatus === "retry" || queueStatus === "dialing";
  // Another call is on its way and we have nothing clear yet: say so, rather than leaving them in a list to call again.
  if (queued && calls.length && (!said || said.outcome === UNCLEAR)) return { bucket: "waiting", call: said ?? calls[0]! };
  if (said) return { bucket: outcomeKey(said.outcome!), call: said };
  const picked = calls.find(c => c.status === "completed");
  if (picked) return { bucket: "silent", call: picked };
  // A machine answered: not a person who cut the call, and not a missed call either.
  const machine = calls.find(c => c.status === "voicemail");
  if (machine && !queued) return { bucket: "voicemail", call: machine };
  const last = calls[0] ?? null;
  if (queueStatus === "done") return { bucket: last ? "unreached" : "new", call: last };
  return { bucket: last ? "waiting" : "new", call: last };
}

export interface Person {
  contactId: string; name: string; phone: string; details: Record<string, string>; bucket: string;
  calls: number; lastCallAt: Date | null; callId: string | null; summary: string | null;
  answers: { key?: string; label: string; value: string }[]; actioned: boolean; tickable: boolean; onDncList: boolean;
  /** Their own words behind the result, and the time they asked to be called back. */
  said: string | null; callbackTime: string | null;
  /** The plain reason they are in this list, for example "Rating 3 out of 5: homework is not checked". */
  why: string | null;
  /** When the call that put them here took place. */
  callAt: Date | null;
  /** The same answers by their key, for charts and filtering. */
  values: Record<string, string>;
  /** Their row in this campaign, the ticks staff put on it, and whether a call is already on its way. */
  ccId: string; marks: string[]; queued: boolean;
  /** For "Cut early": why the call ended, from what was said. */
  cut: { kind: CutKind; line: string | null } | null;
  /** When the next call to them is booked (for example a call back at the time they asked), if one is. */
  nextCallAt: Date | null;
  /** A real person picked up at least once, and what that came to (their list as if no more calls were due). Null if never answered. */
  answered: string | null;
}
/** A column from the uploaded sheet that is worth filtering by (a few repeating values, e.g. branch or class). */
export interface Facet { key: string; label: string; options: string[] }

const MAX_OPTIONS = 30;
// "2 and 6" means this family belongs under class 2 and under class 6.
export const tokens = (v: string) => v.split(/\s*(?:,|&|\/|\band\b)\s*/i).map(s => s.trim()).filter(Boolean);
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

/** `ids`: several campaigns read as one (the test dashboard). `draft`: use the dashboard design that is not live yet. */
export async function loadPeople(db: Q, tenantId: string, c: { id: string; ids?: string[]; agent_id: string; status?: string }, branchIds?: BranchIds, opts: { draft?: boolean } = {}): Promise<{ people: Person[]; buckets: Bucket[]; facets: Facet[]; outcomes: string[]; charts: Chart[]; goal: string; board: Board; rules: Record<string, ResultRule> }> {
  const campaigns = c.ids ?? [c.id];
  const row = (await db.query(`select v.config, case when $3::boolean then coalesce(a.board_draft, a.board) else a.board end as board from agents a join agent_versions v on v.agent_id=a.id and v.version=case when $3::boolean then a.current_version else coalesce(a.live_version, a.current_version) end
    where a.id=$1 and a.tenant_id=$2`, [c.agent_id, tenantId, !!opts.draft])).rows[0];
  const config = row?.config, board = readBoard(row?.board);
  // Nothing more will be dialled in a finished campaign, whatever its rows still say.
  const over = c.status === "stopped" || c.status === "completed";
  const current = Array.isArray(config?.outcomes) ? (config.outcomes as string[]) : [];
  const rules = config?.resultRules as Record<string, ResultRule> | undefined;
  const queue = (await db.query(`select cc.id, cc.status, cc.marks, cc.contact_id, cc.next_attempt_at, ct.name, ct.phone, ct.custom,
      exists (select 1 from dnc_entries d where d.tenant_id=$2 and d.phone=ct.phone) as on_dnc
    from campaign_contacts cc join contacts ct on ct.id=cc.contact_id and ct.tenant_id=$2
    where cc.campaign_id = any($1::uuid[]) and cc.tenant_id=$2 order by ct.name, cc.id`, [campaigns, tenantId])).rows;

  const params: unknown[] = [campaigns, tenantId];
  const scope = branchCond(branchIds, "coalesce(v.branch_id, (select a.branch_id from agents a where a.id=v.agent_id))", params);
  params.push(CANNED); const cannedAt = params.length;
  const rows = (await db.query(`select v.id, v.campaign_contact_id, v.status::text as status, v.outcome, v.summary, coalesce(v.started_at, v.created_at) as at,
      coalesce(er.actioned,false) as actioned, er.conversation_id is not null as tickable, coalesce(er."values",'{}'::jsonb) as values,
      tr.uturns, tr.still, tr.last_agent as "lastAgent"
    from conversations v left join extracted_results er on er.conversation_id=v.id and er.tenant_id=$2
    left join lateral (select count(*) filter (where e->>'role'='user')::int as uturns,
        count(*) filter (where e->>'role'='agent' and e->>'text' = any($${cannedAt}::text[]))::int as still,
        (array_agg(e->>'text' order by o desc) filter (where e->>'role'='agent' and not (e->>'text' = any($${cannedAt}::text[]))))[1] as last_agent
      from transcripts t, jsonb_array_elements(t.turns) with ordinality as x(e, o) where t.conversation_id=v.id) tr on true
    where v.campaign_id = any($1::uuid[]) and v.tenant_id=$2 and ${scope} order by v.created_at desc, v.id desc`, params)).rows;
  const callsBy = new Map<string, PersonCall[]>();
  for (const r of rows) {
    // "Completed" only says the call happened, so it is not a result.
    if (r.outcome) r.outcome = /^completed$/i.test(r.outcome) ? null : current.length ? currentName(r.outcome, current) : r.outcome;
    (callsBy.get(r.campaign_contact_id) ?? callsBy.set(r.campaign_contact_id, []).get(r.campaign_contact_id)!).push(r as PersonCall);
  }

  const fields = await getFields(db, tenantId, c.agent_id);
  const people: Person[] = queue.map(q => {
    const calls = callsBy.get(q.id) ?? [];
    const marks: string[] = q.marks ?? [];
    const status = over && (q.status === "pending" || q.status === "retry") ? "done" : q.status;
    const { bucket, call } = placePerson(status, calls, !!board.closeMark && marks.includes(board.closeMark));
    // Someone who answered and is due another call still counts as answered, under what that call came to.
    const answered = calls.some(k => k.status === "completed") ? placePerson("done", calls, !!board.closeMark && marks.includes(board.closeMark)).bucket : null;
    // Answers can come from different calls; the newest one wins.
    const values: Record<string, unknown> = {};
    for (const k of [...calls].reverse()) for (const [key, v] of Object.entries(k.values ?? {})) if (v !== null && v !== "") values[key] = v;
    return {
      ccId: q.id, marks, queued: status === "pending" || status === "retry" || status === "dialing",
      nextCallAt: status === "retry" && q.next_attempt_at ? new Date(q.next_attempt_at) : null,
      contactId: q.contact_id, name: q.name, phone: q.phone,
      details: Object.fromEntries(Object.entries(q.custom ?? {}).map(([k, v]) => [k, String(v ?? "").trim()]).filter(([, v]) => v)),
      bucket, answered, calls: calls.length, lastCallAt: calls[0]?.at ?? null, callId: call?.id ?? null, summary: call?.summary ?? null,
      answers: fields.filter(f => f.key in values).map(f => ({ key: f.key, label: f.label, value: show(values[f.key]) })),
      values: Object.fromEntries(fields.filter(f => f.key in values).map(f => [f.key, show(values[f.key])])),
      actioned: call?.actioned ?? false, tickable: call?.tickable ?? false, onDncList: q.on_dnc,
      said: typeof call?.values?._said === "string" ? toEnglishLetters(call.values._said) : null,
      why: typeof call?.values?._why === "string" ? call.values._why : bucket === "silent" ? cutReason(call)?.text ?? null : null, callAt: call?.at ?? null,
      cut: bucket === "silent" ? (() => { const r = cutReason(call); return r ? { kind: r.kind, line: r.line } : null; })() : null,
      callbackTime: Object.entries(values).find(([k]) => /call.?back/i.test(k))?.[1]?.toString() ?? null,
    };
  });

  const outcomes = [...current, ...people.filter(p => p.bucket.startsWith("o:")).map(p => p.bucket.slice(2))];
  const defs = new Map<string, Omit<Bucket, "count">>();
  for (const o of outcomes) if (!DNC.test(o)) { const b = outcomeBucket(o, rules); defs.set(b.key, { ...b, label: board.labels[o] ?? b.label }); }
  for (const [key, b] of Object.entries(FIXED)) defs.set(key, { key, ...b });
  if (board.closeMark) defs.set("marked", { key: "marked", label: board.closeMark, group: "no", hint: "Ticked by your staff" });
  // Unclear ones are looked at last.
  const rank = (key: string) => {
    const name = key.slice(2), at = board.order.indexOf(name);
    return board.order.length ? (at < 0 ? board.order.length : at) : actRank(name, current, !!config?.dashboard);
  };
  const buckets = [...defs.values()].map(b => ({ ...b, count: people.filter(p => p.bucket === b.key).length }))
    // To-act buckets first: comparing them only with each other, with others in between, does not sort reliably.
    .sort((a, b) => Number(b.group === "act") - Number(a.group === "act") || (a.group === "act" ? rank(a.key) - rank(b.key) : 0));
  const charts = chartsFor(config?.dashboard, fields, Array.isArray(config?.details) ? config.details : []);
  return { people, buckets, facets: facetsOf(people), outcomes: current.length ? current : Object.keys(rules ?? {}), charts, goal: config?.dashboard?.goal ?? "", board, rules: rules ?? {} };
}

/** "after 5", "5 pm", "Evening around 5" -> minutes from midnight, for putting callbacks in order. Unknown times go last. */
export function timeOrder(text: string | null): number {
  const m = text?.match(/(\d{1,2})(?:[:.](\d{2}))?\s*([ap])?\.?m?/i);
  if (!m) return 24 * 60 + 1;
  let h = Number(m[1]);
  // Calls happen from 9 AM to 9 PM, so a bare "5" means 5 in the evening.
  if (m[3]?.toLowerCase() === "p" ? h < 12 : !m[3] && h < 9) h += 12;
  return h * 60 + Number(m[2] ?? 0);
}

/** Days a waiting person is past the business's own deadline for their list (0 when on time, ticked off, or no deadline is set). */
export function overdueDays(p: Pick<Person, "bucket" | "actioned" | "callAt">, board: Pick<Board, "due">, now = new Date()): number {
  const name = p.bucket.startsWith("o:") ? p.bucket.slice(2) : undefined;
  const days = name === undefined ? undefined : board.due[name];
  return p.actioned || !p.callAt || days === undefined ? 0 : overdueBy(p.callAt, days, now);
}

/**
 * The list on screen. With nothing chosen it is the to-do list; a search looks through everyone.
 * Other choices: "all", "done", one result ("o:..."), or a whole group ("group:...").
 */
export function view(people: Person[], buckets: Bucket[], f: PeopleFilter): Person[] {
  if (!f.bucket) return f.q || f.follow || Object.keys(f.answers ?? {}).length ? people : toDo(people, buckets);
  if (f.bucket === "all") return people;
  if (f.bucket === "done") { const act = new Set(buckets.filter(b => b.group === "act").map(b => b.key)); return people.filter(p => act.has(p.bucket) && p.actioned); }
  return [...inBucket(people, buckets, f.bucket)].sort((a, b) => Number(a.actioned) - Number(b.actioned) || timeOrder(a.callbackTime) - timeOrder(b.callbackTime));
}

/** What is still to be done: waiting people not ticked off, most urgent first. */
export function toDo(people: Person[], buckets: Bucket[]): Person[] {
  const rank = new Map(buckets.filter(b => b.group === "act").map((b, i) => [b.key, i]));
  return people.filter(p => rank.has(p.bucket) && !p.actioned)
    .sort((a, b) => rank.get(a.bucket)! - rank.get(b.bucket)! || timeOrder(a.callbackTime) - timeOrder(b.callbackTime));
}

/** A person fixes a wrong result. It wins over any later automatic reading. */
export async function correctResult(db: Db, ctx: Ctx, conversationId: string, outcome: string): Promise<void> {
  assertWrite(ctx);
  if (!isUuid(conversationId)) throw new UserError("That call was not found.");
  const v = (await db.query(`select v.agent_id, v.contact_id, v.campaign_contact_id, v.outcome, coalesce(v.branch_id, a.branch_id) as branch_id, ver.config
    from conversations v join agents a on a.id=v.agent_id join agent_versions ver on ver.agent_id=a.id and ver.version=a.current_version
    where v.id=$1 and v.tenant_id=$2`, [conversationId, ctx.tenantId])).rows[0];
  if (!v || !branchAllowed(ctx.branchIds, v.branch_id)) throw new UserError("That call was not found.");
  const allowed = Array.isArray(v.config?.outcomes) ? (v.config.outcomes as string[]) : [];
  if (!allowed.includes(outcome)) throw new UserError("Choose one of the results listed.");
  await db.query("update conversations set outcome=$3 where id=$1 and tenant_id=$2", [conversationId, ctx.tenantId, outcome]);
  await db.query(`insert into extracted_results(tenant_id,conversation_id,agent_id,"values") values ($1,$2,$3,'{"_by":"person"}')
    on conflict (conversation_id) do update set "values" = (coalesce(extracted_results."values",'{}'::jsonb) - '_said') || '{"_by":"person"}', actioned=false`, [ctx.tenantId, conversationId, v.agent_id]);
  if (v.campaign_contact_id) await db.query("update campaign_contacts set last_outcome=$3 where id=$1 and tenant_id=$2 and status <> 'skipped_dnc'", [v.campaign_contact_id, ctx.tenantId, outcome]);
  // Marking "do not call" by hand must also stop the calls.
  if (DNC.test(outcome) && v.contact_id) await db.query(`insert into dnc_entries(tenant_id,phone,reason,branch_id)
    select $1, c.phone, 'marked on the dashboard', $3::uuid from contacts c where c.id=$2 and c.tenant_id=$1
      and not exists (select 1 from dnc_entries d where d.tenant_id=$1 and d.phone=c.phone)`, [ctx.tenantId, v.contact_id, v.branch_id]);
  await audit(db, ctx, "results.corrected", "conversation", conversationId, { from: v.outcome, to: outcome });
}

/** A staff tick such as "Link sent". Only the ticks set up for this agent are accepted. */
export async function setMark(db: Db, ctx: Ctx, ccId: string, mark: string, on: boolean): Promise<void> {
  assertWrite(ctx);
  if (!isUuid(ccId)) throw new UserError("That person was not found.");
  const r = (await db.query(`select a.board, coalesce(c.branch_id, a.branch_id) as branch_id from campaign_contacts cc join campaigns c on c.id=cc.campaign_id join agents a on a.id=c.agent_id
    where cc.id=$1 and cc.tenant_id=$2`, [ccId, ctx.tenantId])).rows[0];
  if (!r || !branchAllowed(ctx.branchIds, r.branch_id)) throw new UserError("That person was not found.");
  if (!readBoard(r.board).marks.includes(mark)) throw new UserError("That tick is not used here.");
  await db.query("update campaign_contacts set marks = case when $3 then array_append(array_remove(marks,$4),$4) else array_remove(marks,$4) end where id=$1 and tenant_id=$2", [ccId, ctx.tenantId, on, mark]);
  await audit(db, ctx, "results.mark", "campaign_contact", ccId, { mark, on });
}

export interface PeopleFilter { bucket?: string; q?: string; follow?: "open" | "done"; details: Record<string, string>; answers?: Record<string, string> }

/** Reads the filters from a page address. Sheet columns use the "f_" prefix, answers from the calls "a_". */
export function readFilter(sp: Record<string, string | string[] | undefined>): PeopleFilter {
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : (sp[k] as string | undefined))?.trim() || undefined;
  const follow = one("follow");
  const details: Record<string, string> = {};
  const answers: Record<string, string> = {};
  for (const k of Object.keys(sp)) {
    if (k.startsWith("f_") && one(k)) details[k.slice(2)] = one(k)!;
    if (k.startsWith("a_") && one(k)) answers[k.slice(2)] = one(k)!;
  }
  return { bucket: one("bucket"), q: one("q"), follow: follow === "open" || follow === "done" ? follow : undefined, details,
    ...(Object.keys(answers).length ? { answers } : {}) };
}

export function filterQuery(f: PeopleFilter, extra: Record<string, string | undefined> = {}): string {
  const u = new URLSearchParams();
  const all = { bucket: f.bucket, q: f.q, follow: f.follow, ...Object.fromEntries(Object.entries(f.details).map(([k, v]) => [`f_${k}`, v])),
    ...Object.fromEntries(Object.entries(f.answers ?? {}).map(([k, v]) => [`a_${k}`, v])), ...extra };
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
    && Object.entries(f.details).every(([k, v]) => tokens(p.details[k] ?? "").includes(v))
    && Object.entries(f.answers ?? {}).every(([k, v]) => p.values[k] === v));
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
