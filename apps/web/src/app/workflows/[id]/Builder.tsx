"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */
import { useMemo, useState, useTransition, type ReactNode } from "react";
import { FIELD_LABELS, OP_LABELS, OPERATORS, STEP_LABEL, validateDefinition, type DryRunResult, type Operator } from "@botbricks/workflows";
import type { BuilderOptions } from "@/lib/workflows/service";
import { publishAction, saveDraftAction, testRunAction } from "../actions";

/**
 * Plain-language builder. The draft is loose JSON (it may be half filled in); the same zod schema the runner uses validates it
 * live, and publishing re-validates on the server.
 */
type J = Record<string, any>;
interface Draft { schemaVersion?: number; trigger: J | null; conditions?: { match: "all" | "any"; rules: J[] }; steps: J[] }
interface Props { id: string; initialName: string; initial: unknown; options: BuilderOptions; samples: { id: string; label: string }[]; hasDraft: boolean }

const sel = "rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm text-slate-900 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20";
const txt = sel + " w-40";
const newId = (type: string) => `${type}_${Math.random().toString(36).slice(2, 7)}`;
const asDraft = (v: unknown): Draft => {
  const d = (v && typeof v === "object" ? v : {}) as J;
  return { schemaVersion: 1, trigger: d.trigger ?? null, conditions: d.conditions, steps: Array.isArray(d.steps) ? d.steps : [] };
};

const TRIGGER_CARDS: { type: string; title: string; body: string; make: () => J }[] = [
  { type: "conversation.completed", title: "When a call ends with…", body: "A particular result: promised to pay, not answered, asked for a callback.", make: () => ({ type: "conversation.completed", agentIds: [], campaignIds: [], channels: [], statuses: [], outcomes: [], fields: [] }) },
  { type: "campaign.completed", title: "When a campaign finishes", body: "Every contact in the campaign has been called.", make: () => ({ type: "campaign.completed", campaignIds: [], agentIds: [] }) },
  { type: "contact.added", title: "When a contact is added to a list", body: "New admissions enquiry, new customer, new patient.", make: () => ({ type: "contact.added", listIds: [] }) },
  { type: "schedule", title: "On a schedule", body: "Every day or every week at a time you choose (IST).", make: () => ({ type: "schedule", frequency: "daily", time: "09:00", days: [] }) },
  { type: "manual", title: "When I run it", body: "Press Run for one contact whenever you need it.", make: () => ({ type: "manual" }) },
  { type: "gbp.review.received", title: "When a Google review arrives", body: "Needs Google Business Profile agents (coming soon).", make: () => ({ type: "gbp.review.received" }) },
];
const STEP_MENU: { type: string; make: () => J }[] = [
  { type: "wait", make: () => ({ type: "wait", mode: "for", amount: 1, unit: "days" }) },
  { type: "whatsapp", make: () => ({ type: "whatsapp", templateName: "", language: "en", variables: {} }) },
  { type: "call", make: () => ({ type: "call", agentId: "" }) },
  { type: "email", make: () => ({ type: "email", to: "admins", userIds: [], subject: "", message: "" }) },
  { type: "webhook", make: () => ({ type: "webhook", webhookId: "" }) },
  { type: "tag", make: () => ({ type: "tag", action: "add", tag: "" }) },
  { type: "move_list", make: () => ({ type: "move_list", listId: "" }) },
  { type: "mark_result", make: () => ({ type: "mark_result", actioned: true, assignTo: null }) },
  { type: "branch", make: () => ({ type: "branch", match: "all", rules: [{ field: "outcome", op: "eq", value: "" }], then: [], else: [] }) },
];
const STATUS_OPTIONS = [["completed", "answered"], ["no_answer", "not answered"], ["busy", "busy"], ["voicemail", "voicemail"], ["failed", "failed"]];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default function Builder({ id, initialName, initial, options, samples, hasDraft }: Props) {
  const [name, setName] = useState(initialName);
  const [draft, setDraft] = useState<Draft>(() => asDraft(initial));
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState<{ ok?: string; error?: string; errors?: string[] }>({});
  const [test, setTest] = useState<{ result?: DryRunResult; sample?: string; error?: string; errors?: string[] } | null>(null);
  const [sample, setSample] = useState("");
  const [pending, start] = useTransition();
  const check = useMemo(() => validateDefinition(draft), [draft]);
  const update = (d: Draft) => { setDraft(d); setDirty(true); setMsg({}); };

  const fieldOptions = useMemo(() => {
    const base = Object.entries(FIELD_LABELS).filter(([k]) => !["contact.phone", "contact.list_id", "direction"].includes(k));
    return [...options.fields.map(f => [`extracted.${f.key}`, `${f.label} (what the agent collected)`] as [string, string]), ...base];
  }, [options.fields]);

  const save = () => start(async () => { const r = await saveDraftAction(id, name, draft); setMsg(r); if (!r.error) setDirty(false); });
  const publish = () => start(async () => { const r = await publishAction(id, name, draft); setMsg(r); if (r.ok) setDirty(false); });
  const runTest = () => start(async () => setTest(await testRunAction(draft, sample || null)));

  return (
    <div className="mt-6 space-y-6">
      <div className="card">
        <label htmlFor="wf-name" className="label">Name</label>
        <input id="wf-name" className="input max-w-xl" value={name} maxLength={120} onChange={e => { setName(e.target.value); setDirty(true); }} />
      </div>

      <section className="card" aria-labelledby="trigger-h">
        <h2 id="trigger-h" className="card-title">1. When should it start?</h2>
        {!draft.trigger ? (
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {TRIGGER_CARDS.map(c => (
              <button key={c.type} type="button" onClick={() => update({ ...draft, trigger: c.make() })}
                className="rounded-xl border border-slate-200 bg-white p-4 text-left transition hover:border-brand-200 hover:bg-brand-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand">
                <span className="block font-semibold text-slate-900">{c.title}</span><span className="mt-1 block text-sm text-slate-600">{c.body}</span>
              </button>
            ))}
          </div>
        ) : (
          <div className="mt-3">
            <TriggerEditor t={draft.trigger} onChange={t => update({ ...draft, trigger: t })} options={options} fieldOptions={fieldOptions} />
            <button type="button" className="mt-3 text-sm text-brand hover:underline" onClick={() => update({ ...draft, trigger: null })}>Change what starts it</button>
          </div>
        )}
      </section>

      {draft.trigger && (
        <section className="card" aria-labelledby="cond-h">
          <h2 id="cond-h" className="card-title">2. Only if… <span className="text-sm font-normal text-slate-500">(optional)</span></h2>
          {draft.conditions ? (
            <div className="mt-3">
              <p className="text-sm text-slate-700">Continue only if <MatchSelect v={draft.conditions.match} onChange={m => update({ ...draft, conditions: { ...draft.conditions!, match: m } })} /> of these are true:</p>
              <RulesEditor rules={draft.conditions.rules} fields={fieldOptions} onChange={rules => update({ ...draft, conditions: rules.length ? { ...draft.conditions!, rules } : undefined })} />
            </div>
          ) : <button type="button" className="btn-secondary mt-3" onClick={() => update({ ...draft, conditions: { match: "all", rules: [{ field: "outcome", op: "eq", value: "" }] } })}>Add a condition</button>}
        </section>
      )}

      {draft.trigger && (
        <section className="card" aria-labelledby="steps-h">
          <h2 id="steps-h" className="card-title">3. Then do this</h2>
          <StepList steps={draft.steps} onChange={steps => update({ ...draft, steps })} options={options} fieldOptions={fieldOptions} allowBranch />
        </section>
      )}

      <section className="card" aria-labelledby="test-h">
        <h2 id="test-h" className="card-title">Test run</h2>
        <p className="mt-1 text-sm text-slate-600">See what would happen for a real past call, without sending, calling or changing anything.</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <label htmlFor="sample" className="sr-only">Sample conversation</label>
          <select id="sample" className={sel + " max-w-md"} value={sample} onChange={e => setSample(e.target.value)}>
            <option value="">Built-in sample: Ravi Kumar promised to pay</option>
            {samples.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
          <button type="button" className="btn-secondary" disabled={pending || !check.ok} onClick={runTest}>Test run</button>
        </div>
        {test && <TestResultView t={test} />}
      </section>

      <div className="sticky bottom-0 z-10 -mx-1 rounded-2xl border border-slate-200 bg-white/95 p-4 shadow-lift backdrop-blur">
        {!check.ok && draft.trigger && <ul className="mb-3 list-disc pl-5 text-sm text-amber-800" aria-live="polite">{check.errors.slice(0, 6).map(e => <li key={e}>{e}</li>)}</ul>}
        {msg.errors && <ul role="alert" className="mb-3 list-disc pl-5 text-sm text-red-800">{msg.errors.map(e => <li key={e}>{e}</li>)}</ul>}
        {msg.error && <p role="alert" className="mb-3 text-sm text-red-800">{msg.error}</p>}
        {msg.ok && <p role="status" className="mb-3 text-sm text-green-800">{msg.ok}</p>}
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="btn-primary" disabled={pending || !check.ok} onClick={publish}>Publish new version</button>
          <button type="button" className="btn-secondary" disabled={pending} onClick={save}>Save draft</button>
          <span className="text-xs text-slate-500">{pending ? "Working…" : dirty ? "Unsaved changes" : hasDraft ? "Draft saved, not published" : ""}</span>
        </div>
      </div>
    </div>
  );
}

/* ---------------- trigger ---------------- */

function TriggerEditor({ t, onChange, options, fieldOptions }: { t: J; onChange: (t: J) => void; options: BuilderOptions; fieldOptions: [string, string][] }) {
  const set = (p: J) => onChange({ ...t, ...p });
  switch (t.type) {
    case "conversation.completed":
      return (
        <div className="space-y-3 text-sm leading-9 text-slate-800">
          <p>When a <select aria-label="Channel" className={sel} value={t.channels?.[0] ?? ""} onChange={e => set({ channels: e.target.value ? [e.target.value] : [] })}><option value="">call or WhatsApp chat</option><option value="voice">call</option><option value="whatsapp">WhatsApp chat</option></select> with{" "}
            <select aria-label="Agent" className={sel} value={t.agentIds?.[0] ?? ""} onChange={e => set({ agentIds: e.target.value ? [e.target.value] : [] })}><option value="">any agent</option>{options.agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select>{" "}
            in <select aria-label="Campaign" className={sel} value={t.campaignIds?.[0] ?? ""} onChange={e => set({ campaignIds: e.target.value ? [e.target.value] : [] })}><option value="">any campaign</option>{options.campaigns.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>{" "}
            ends as <select aria-label="Call status" className={sel} value={t.statuses?.[0] ?? ""} onChange={e => set({ statuses: e.target.value ? [e.target.value] : [] })}><option value="">any result</option>{STATUS_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>{" "}
            with outcome <select aria-label="Outcome" className={sel} value={t.outcomes?.[0] ?? ""} onChange={e => set({ outcomes: e.target.value ? [e.target.value] : [] })}><option value="">any outcome</option>{options.outcomes.map(o => <option key={o} value={o}>{o}</option>)}</select>
          </p>
          <div><p>and what the agent collected says:</p>
            <RulesEditor rules={t.fields ?? []} fields={fieldOptions} onChange={fields => set({ fields })} emptyText="Anything (no field filter)" addText="Add a field check" /></div>
        </div>
      );
    case "campaign.completed":
      return <p className="text-sm leading-9">When <select aria-label="Campaign" className={sel} value={t.campaignIds?.[0] ?? ""} onChange={e => set({ campaignIds: e.target.value ? [e.target.value] : [] })}><option value="">any campaign</option>{options.campaigns.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select> finishes calling everyone.</p>;
    case "contact.added":
      return <p className="text-sm leading-9">When a contact is added to <select aria-label="List" className={sel} value={t.listIds?.[0] ?? ""} onChange={e => set({ listIds: e.target.value ? [e.target.value] : [] })}><option value="">choose a list…</option>{options.lists.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select> <span className="text-slate-500">(contacts already in the list when you switch it on are not included)</span></p>;
    case "schedule":
      return (
        <div className="text-sm leading-9">
          <p>Every <select aria-label="How often" className={sel} value={t.frequency} onChange={e => set({ frequency: e.target.value, days: e.target.value === "weekly" ? (t.days?.length ? t.days : [1]) : [] })}><option value="daily">day</option><option value="weekly">week on…</option></select>{" "}
            at <input aria-label="Time (IST)" type="time" className={sel} value={t.time} onChange={e => set({ time: e.target.value })} /> IST</p>
          {t.frequency === "weekly" && <fieldset className="flex flex-wrap gap-3"><legend className="sr-only">Days</legend>{DAYS.map((d, i) => (
            <label key={d} className="inline-flex items-center gap-1"><input type="checkbox" checked={t.days?.includes(i)} onChange={e => set({ days: e.target.checked ? [...(t.days ?? []), i].sort() : (t.days ?? []).filter((x: number) => x !== i) })} />{d}</label>))}</fieldset>}
          <p className="text-xs text-slate-500">Scheduled runs have no contact, so they can wait, email the team or call your webhook.</p>
        </div>
      );
    case "manual":
      return <p className="text-sm">When someone presses <b>Run now</b> on the run history page, optionally for one contact.</p>;
    case "gbp.review.received":
      return <p className="text-sm leading-9">When a Google review arrives rated <select aria-label="From stars" className={sel} value={t.minRating ?? 1} onChange={e => set({ minRating: Number(e.target.value) })}>{[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n}</option>)}</select> to{" "}
        <select aria-label="To stars" className={sel} value={t.maxRating ?? 5} onChange={e => set({ maxRating: Number(e.target.value) })}>{[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n}</option>)}</select> stars.</p>;
    default: return <p className="text-sm text-red-700">Unknown trigger.</p>;
  }
}

/* ---------------- conditions ---------------- */

function MatchSelect({ v, onChange }: { v: "all" | "any"; onChange: (v: "all" | "any") => void }) {
  return <select aria-label="Match" className={sel} value={v} onChange={e => onChange(e.target.value as "all" | "any")}><option value="all">all</option><option value="any">any</option></select>;
}
const NO_VALUE = new Set(["is_empty", "not_empty"]);
function RulesEditor({ rules, fields, onChange, emptyText, addText = "Add a check" }: { rules: J[]; fields: [string, string][]; onChange: (r: J[]) => void; emptyText?: string; addText?: string }) {
  const setRule = (i: number, p: J) => onChange(rules.map((r, j) => j === i ? { ...r, ...p } : r));
  return (
    <div className="mt-2 space-y-2">
      {!rules.length && emptyText && <p className="text-sm text-slate-500">{emptyText}</p>}
      {rules.map((r, i) => {
        const known = fields.some(([k]) => k === r.field);
        return (
          <div key={i} className="flex flex-wrap items-center gap-2 text-sm">
            <select aria-label="Field" className={sel} value={known ? r.field : "__other"} onChange={e => setRule(i, { field: e.target.value === "__other" ? "extracted." : e.target.value })}>
              {fields.map(([k, l]) => <option key={k} value={k}>{l}</option>)}<option value="__other">Another collected field…</option>
            </select>
            {!known && <input aria-label="Field key" className={txt} placeholder="field_key" value={String(r.field).replace(/^extracted\./, "")} onChange={e => setRule(i, { field: `extracted.${e.target.value.trim().toLowerCase().replace(/[^a-z0-9_]/g, "_")}` })} />}
            <select aria-label="Comparison" className={sel} value={r.op} onChange={e => setRule(i, { op: e.target.value, value: NO_VALUE.has(e.target.value) ? undefined : e.target.value === "in" ? [] : (Array.isArray(r.value) ? r.value.join(", ") : r.value ?? "") })}>
              {OPERATORS.map(o => <option key={o} value={o}>{OP_LABELS[o as Operator]}</option>)}
            </select>
            {!NO_VALUE.has(r.op) && (r.op === "in"
              ? <input aria-label="Values (comma separated)" className={txt} placeholder="yes, maybe" value={(r.value ?? []).join(", ")} onChange={e => setRule(i, { value: e.target.value.split(",").map((s: string) => s.trim()).filter(Boolean) })} />
              : <input aria-label="Value" className={txt} placeholder="yes" value={r.value ?? ""} onChange={e => setRule(i, { value: e.target.value })} />)}
            <button type="button" className="text-slate-500 hover:text-red-700" aria-label="Remove check" onClick={() => onChange(rules.filter((_, j) => j !== i))}>✕</button>
          </div>
        );
      })}
      <button type="button" className="text-sm text-brand hover:underline" onClick={() => onChange([...rules, { field: fields[0]?.[0] ?? "outcome", op: "eq", value: "" }])}>+ {addText}</button>
    </div>
  );
}

/* ---------------- steps ---------------- */

function StepList({ steps, onChange, options, fieldOptions, allowBranch }: { steps: J[]; onChange: (s: J[]) => void; options: BuilderOptions; fieldOptions: [string, string][]; allowBranch: boolean }) {
  const [adding, setAdding] = useState("");
  const move = (i: number, d: number) => { const a = [...steps]; const [x] = a.splice(i, 1); a.splice(i + d, 0, x!); onChange(a); };
  return (
    <div className="mt-3 space-y-3">
      {!steps.length && <p className="text-sm text-slate-500">No steps yet.</p>}
      {steps.map((s, i) => (
        <div key={s.id ?? i} className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
          <div className="flex items-start gap-3">
            <span className="mt-1 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand-50 text-xs font-semibold text-brand-800" aria-hidden="true">{i + 1}</span>
            <div className="min-w-0 flex-1"><StepEditor s={s} onChange={n => onChange(steps.map((x, j) => j === i ? n : x))} options={options} fieldOptions={fieldOptions} /></div>
            <div className="flex shrink-0 gap-1 text-slate-500">
              <button type="button" aria-label="Move up" disabled={i === 0} className="px-1 hover:text-slate-900 disabled:opacity-30" onClick={() => move(i, -1)}>↑</button>
              <button type="button" aria-label="Move down" disabled={i === steps.length - 1} className="px-1 hover:text-slate-900 disabled:opacity-30" onClick={() => move(i, 1)}>↓</button>
              <button type="button" aria-label="Remove step" className="px-1 hover:text-red-700" onClick={() => onChange(steps.filter((_, j) => j !== i))}>✕</button>
            </div>
          </div>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor={`add-${allowBranch ? "main" : "arm"}-${steps.length}`}>Add a step</label>
        <select id={`add-${allowBranch ? "main" : "arm"}-${steps.length}`} className={sel} value={adding} onChange={e => setAdding(e.target.value)}>
          <option value="">Add a step…</option>
          {STEP_MENU.filter(m => allowBranch || m.type !== "branch").map(m => <option key={m.type} value={m.type}>{STEP_LABEL[m.type as keyof typeof STEP_LABEL]}</option>)}
        </select>
        <button type="button" className="btn-secondary !py-1.5" disabled={!adding} onClick={() => { const m = STEP_MENU.find(x => x.type === adding)!; onChange([...steps, { id: newId(m.type), ...m.make() }]); setAdding(""); }}>Add</button>
      </div>
    </div>
  );
}

const Line = ({ children }: { children: ReactNode }) => <p className="text-sm leading-9 text-slate-800">{children}</p>;
function StepEditor({ s, onChange, options, fieldOptions }: { s: J; onChange: (s: J) => void; options: BuilderOptions; fieldOptions: [string, string][] }) {
  const set = (p: J) => onChange({ ...s, ...p });
  switch (s.type) {
    case "wait":
      return (
        <Line>Wait <select aria-label="Wait how" className={sel} value={s.mode} onChange={e => set(e.target.value === "for" ? { mode: "for", amount: s.amount ?? 1, unit: s.unit ?? "days", time: undefined } : { mode: e.target.value, time: s.time ?? "09:00", amount: undefined, unit: undefined })}>
          <option value="for">for</option><option value="next_day_at">until the next day at</option><option value="at_next">until the next</option></select>{" "}
          {s.mode === "for" ? <><input aria-label="Amount" type="number" min={1} max={720} className={sel + " w-20"} value={s.amount ?? 1} onChange={e => set({ amount: Number(e.target.value) })} />{" "}
            <select aria-label="Unit" className={sel} value={s.unit} onChange={e => set({ unit: e.target.value })}><option value="minutes">minutes</option><option value="hours">hours</option><option value="days">days</option></select></>
            : <><input aria-label="Time (IST)" type="time" className={sel} value={s.time ?? "09:00"} onChange={e => set({ time: e.target.value })} /> IST</>}
        </Line>
      );
    case "branch":
      return (
        <div>
          <Line>If <MatchSelect v={s.match ?? "all"} onChange={m => set({ match: m })} /> of these are true:</Line>
          <RulesEditor rules={s.rules ?? []} fields={fieldOptions} onChange={rules => set({ rules })} />
          <div className="mt-3 grid gap-3 lg:grid-cols-2">
            <div className="rounded-lg border border-green-200 bg-white p-3"><p className="text-xs font-semibold uppercase tracking-wide text-green-700">Then</p>
              <StepList steps={s.then ?? []} onChange={then => set({ then })} options={options} fieldOptions={fieldOptions} allowBranch={false} /></div>
            <div className="rounded-lg border border-slate-200 bg-white p-3"><p className="text-xs font-semibold uppercase tracking-wide text-slate-600">Otherwise</p>
              <StepList steps={s.else ?? []} onChange={els => set({ else: els })} options={options} fieldOptions={fieldOptions} allowBranch={false} /></div>
          </div>
        </div>
      );
    case "call":
      return <Line>Call the contact with <select aria-label="Agent" className={sel} value={s.agentId} onChange={e => set({ agentId: e.target.value })}><option value="">choose an agent…</option>{options.agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select>{" "}
        <span className="text-xs text-slate-500">Only between 9 am and 9 pm IST; numbers on the do-not-contact list are skipped; billed per minute like any call.</span></Line>;
    case "whatsapp": {
      const vars = Object.entries((s.variables ?? {}) as Record<string, string>);
      return (
        <div>
          <Line>Send WhatsApp template <input aria-label="Template name" className={txt} placeholder="payment_link" value={s.templateName} onChange={e => set({ templateName: e.target.value.trim().toLowerCase() })} />{" "}
            in <select aria-label="Language" className={sel} value={s.language ?? "en"} onChange={e => set({ language: e.target.value })}>{[["en", "English"], ["hi", "Hindi"], ["te", "Telugu"], ["ta", "Tamil"], ["kn", "Kannada"], ["mr", "Marathi"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Line>
          <div className="space-y-1">
            {vars.map(([k, v], i) => (
              <div key={i} className="flex flex-wrap items-center gap-2 text-sm">variable <input aria-label="Variable" className={sel + " w-16"} value={k} onChange={e => set({ variables: Object.fromEntries(vars.map(([kk, vv], j) => j === i ? [e.target.value.trim().toLowerCase(), vv] : [kk, vv])) })} />
                = <input aria-label="Value" className={sel + " w-64"} value={v} onChange={e => set({ variables: Object.fromEntries(vars.map(([kk, vv], j) => j === i ? [kk, e.target.value] : [kk, vv])) })} />
                <button type="button" aria-label="Remove variable" className="text-slate-500 hover:text-red-700" onClick={() => set({ variables: Object.fromEntries(vars.filter((_, j) => j !== i)) })}>✕</button></div>
            ))}
            <button type="button" className="text-sm text-brand hover:underline" onClick={() => set({ variables: { ...s.variables, [String(vars.length + 1)]: "{{contact.name}}" } })}>+ Add a variable</button>
            <p className="text-xs text-slate-500">Use {"{{contact.name}}"}, {"{{extracted.amount}}"} and similar to fill in details. Templates must be approved in your WhatsApp Business account.</p>
          </div>
        </div>
      );
    }
    case "webhook":
      return options.webhooks.length
        ? <Line>Send the result to <select aria-label="Webhook" className={sel} value={s.webhookId} onChange={e => set({ webhookId: e.target.value })}><option value="">choose a webhook…</option>{options.webhooks.map(w => <option key={w.id} value={w.id}>{w.label}{w.enabled ? "" : " (off)"}</option>)}</select> <span className="text-xs text-slate-500">Signed and retried, like your other webhooks.</span></Line>
        : <Line>Send the result to your system. <a href="/settings/integrations" className="text-brand underline">Add a webhook in Integrations</a> first (a tenant admin can do this).</Line>;
    case "email":
      return (
        <div className="space-y-2 text-sm">
          <Line>Email <select aria-label="Who" className={sel} value={s.to} onChange={e => set({ to: e.target.value })}><option value="admins">the admins</option><option value="managers">admins and agent managers</option><option value="everyone">the whole team</option><option value="users">these people…</option></select></Line>
          {s.to === "users" && <div className="flex flex-wrap gap-3">{options.members.map(m => <label key={m.id} className="inline-flex items-center gap-1"><input type="checkbox" checked={(s.userIds ?? []).includes(m.id)} onChange={e => set({ userIds: e.target.checked ? [...(s.userIds ?? []), m.id] : (s.userIds ?? []).filter((x: string) => x !== m.id) })} />{m.name}</label>)}</div>}
          <input aria-label="Subject" className="input" placeholder="Subject, e.g. Could not reach {{contact.name}}" value={s.subject} maxLength={150} onChange={e => set({ subject: e.target.value })} />
          <textarea aria-label="Message" className="input" rows={3} maxLength={2000} placeholder="Message" value={s.message} onChange={e => set({ message: e.target.value })} />
        </div>
      );
    case "tag":
      return <Line><select aria-label="Add or remove" className={sel} value={s.action} onChange={e => set({ action: e.target.value })}><option value="add">Add</option><option value="remove">Remove</option></select> the tag <input aria-label="Tag" className={txt} placeholder="promised_to_pay" value={s.tag} onChange={e => set({ tag: e.target.value })} /> {s.action === "add" ? "to" : "from"} the contact</Line>;
    case "move_list":
      return <Line>Move the contact to <select aria-label="List" className={sel} value={s.listId} onChange={e => set({ listId: e.target.value })}><option value="">choose a list…</option>{options.lists.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Line>;
    case "mark_result":
      return <Line>Mark the result <select aria-label="Actioned" className={sel} value={String(s.actioned)} onChange={e => set({ actioned: e.target.value === "true" })}><option value="true">actioned</option><option value="false">not actioned</option></select> and assign it to{" "}
        <select aria-label="Assign to" className={sel} value={s.assignTo ?? ""} onChange={e => set({ assignTo: e.target.value || null })}><option value="">nobody (leave as is)</option>{options.members.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Line>;
    default: return <p className="text-sm text-red-700">Unknown step.</p>;
  }
}

function TestResultView({ t }: { t: { result?: DryRunResult; sample?: string; error?: string; errors?: string[] } }) {
  if (t.error) return <p role="alert" className="mt-3 text-sm text-red-800">{t.error}</p>;
  if (t.errors) return <ul role="alert" className="mt-3 list-disc pl-5 text-sm text-red-800">{t.errors.map(e => <li key={e}>{e}</li>)}</ul>;
  const r = t.result; if (!r) return null;
  return (
    <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4" aria-live="polite">
      <p className="text-xs text-slate-500">Sample: {t.sample}</p>
      {!r.matched ? <p className="mt-1 text-sm font-medium text-amber-800">{r.reason}</p> : (
        <ol className="mt-2 space-y-2">{r.steps.map(s => (
          <li key={s.stepId} className={`text-sm ${s.depth ? "ml-6" : ""}`}>
            <span className={s.result === "skipped" ? "badge-slate" : s.result === "would run" ? "badge-green" : "badge-brand"}>{s.result}</span>{" "}
            <span className="text-slate-900">{s.sentence}</span> <span className="text-xs text-slate-500">· {s.at}{s.detail ? ` · ${s.detail}` : ""}</span>
          </li>))}</ol>
      )}
    </div>
  );
}
