"use client";
import { useEffect, useState } from "react";
import { formatInr } from "@botbricks/core";
import { createCampaignAction } from "./actions";

interface Agent { id: string; name: string; status: string; hasVersion: boolean; currentVersion: number; expectedMinutes: number; sees: { toDo: string[]; charts: string[] } }
interface ListOpt { id: string; name: string; contacts: number; segments: string[] }
interface Estimate { missing?: { key: string; missing: number }[]; contacts: number; blockedByDnc: number; billedMinutesEach: number; ratePaise: number; totalPaise: number; gstPaise: number; totalInclGstPaise: number; balancePaise: number; balanceAfterPaise: number; shortfallPaise: number; sufficient: boolean; rateSource: string }

const inr = (p: number | string) => formatInr(p);
const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12}:00 ${h < 12 ? "AM" : "PM"}`;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const RETRY = [["no_answer", "No answer"], ["busy", "Busy"], ["voicemail", "Voicemail"], ["failed", "Call failed"]] as const;
const STEPS = ["Who to call", "Schedule", "Retries and speed", "Review"];

const inputCls = "w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand";
const btn = "inline-flex items-center justify-center rounded-md bg-brand px-3 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50";
const btnGhost = "inline-flex items-center justify-center rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50";
const card = "rounded-lg border border-slate-200 bg-white p-4 shadow-sm";
const lbl = "mb-1 block text-sm font-medium text-slate-700";

export default function Wizard({ agents, lists, packMax, ratePaise, walletPaise, today, initialListId, branches = [], restricted = false }: {
  agents: Agent[]; lists: ListOpt[]; packMax: number; ratePaise: number; walletPaise: number; today: string; initialListId?: string;
  /** Branches the member may file the campaign under (their own when restricted). */ branches?: { id: string; name: string }[]; restricted?: boolean;
}) {
  const [branchId, setBranchId] = useState("");
  const showBranch = branches.length > 0 && !(restricted && branches.length === 1);
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  const [agentId, setAgentId] = useState(agents[0]?.id ?? "");
  const [listId, setListId] = useState(lists.find(l => l.id === initialListId)?.id ?? lists[0]?.id ?? "");
  const [tag, setTag] = useState("");
  const [start, setStart] = useState(9); const [end, setEnd] = useState(21);
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5, 6]);
  const [startsOn, setStartsOn] = useState(""); const [endsOn, setEndsOn] = useState("");
  const [attempts, setAttempts] = useState(2); const [gap, setGap] = useState(120); const [retryOn, setRetryOn] = useState<string[]>(["no_answer", "busy"]);
  const agent = agents.find(a => a.id === agentId); const list = lists.find(l => l.id === listId);
  const [concurrency, setConcurrency] = useState(Math.min(2, packMax));
  const [minutes, setMinutes] = useState(agent?.expectedMinutes ?? 2);
  const [est, setEst] = useState<Estimate | null>(null); const [estErr, setEstErr] = useState<string | null>(null);

  useEffect(() => { setTag(""); }, [listId]);
  useEffect(() => { if (agent) setMinutes(agent.expectedMinutes); }, [agentId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (step !== 3 || !listId) return;
    let live = true; setEst(null); setEstErr(null);
    fetch(`/campaigns/new/estimate?${new URLSearchParams({ listId, tag, agentId, minutes: String(minutes) })}`).then(async r => {
      const b = await r.json(); if (!live) return; if (!r.ok) setEstErr(b.error ?? "Could not estimate the cost."); else setEst(b);
    }).catch(() => live && setEstErr("Could not estimate the cost. Please try again."));
    return () => { live = false; };
  }, [step, listId, tag, agentId, minutes]);

  const errors: string[][] = [
    [!name.trim() && "Give the campaign a name.", !agentId && "Choose an agent.", !listId && "Choose a contact list."].filter(Boolean) as string[],
    [end <= start && "The calling window must end after it starts.", !days.length && "Pick at least one day.", startsOn && endsOn && endsOn < startsOn && "The end date must be on or after the start date."].filter(Boolean) as string[],
    [concurrency < 1 && "Concurrency must be at least 1.", concurrency > packMax && `Your account allows at most ${packMax} calls at the same time.`, retryOn.length === 0 && attempts > 1 && "Pick at least one outcome to retry, or set attempts to 1."].filter(Boolean) as string[],
    [],
  ];
  const toggleDay = (d: number) => setDays(x => x.includes(d) ? x.filter(y => y !== d) : [...x, d].sort());
  const toggleRetry = (v: string) => setRetryOn(x => x.includes(v) ? x.filter(y => y !== v) : [...x, v]);
  const show = (i: number) => (step === i ? "space-y-4" : "hidden");

  return (
    <form action={createCampaignAction} className="space-y-4">
      <ol className="flex flex-wrap gap-2 text-sm" aria-label="Steps">{STEPS.map((s, i) => <li key={s} className={`rounded-full px-3 py-1 ${i === step ? "bg-brand text-white" : i < step ? "bg-green-100 text-green-800" : "bg-slate-200 text-slate-600"}`}>{i + 1}. {s}</li>)}</ol>

      <section className={`${card} ${show(0)}`}>
        <div><label className={lbl} htmlFor="name">Campaign name</label><input id="name" name="name" className={inputCls} value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Term 2 fee reminder" maxLength={120} /></div>
        <div><label className={lbl} htmlFor="agentId">Agent</label>
          <select id="agentId" name="agentId" className={inputCls} value={agentId} onChange={e => setAgentId(e.target.value)}>{agents.map(a => <option key={a.id} value={a.id}>{a.name}{a.status === "draft" ? " (draft)" : ""}</option>)}</select>
          {agent && <p className="mt-1 text-xs text-slate-500">The campaign will use the agent&apos;s current version (v{agent.currentVersion}). Later edits to the agent will not change a running campaign.</p>}
          {agent && (
            <div className="mt-2 rounded-md border border-slate-200 bg-slate-50 p-3 text-sm">
              <p className="font-medium">Check what your dashboard will show</p>
              <p className="mt-1">To-do list, in order: {agent.sees.toDo.join(", ") || "nothing yet"}</p>
              <p>Charts: {agent.sees.charts.join(", ") || "none"}</p>
              <p className="mt-1 text-xs text-slate-500">Not what you want? <a className="text-brand underline" href={`/agents/${agent.id}?ai=1`}>Change it with AI</a> before starting.</p>
            </div>)}
          {agent && !agent.hasVersion && <p className="mt-1 text-xs text-red-700">This agent has no saved version yet. Save it in the agent builder first.</p>}</div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className={lbl} htmlFor="listId">Contact list</label>
            <select id="listId" name="listId" className={inputCls} value={listId} onChange={e => setListId(e.target.value)}>{lists.map(l => <option key={l.id} value={l.id}>{l.name} ({l.contacts})</option>)}</select></div>
          <div><label className={lbl} htmlFor="tag">Segment (optional tag)</label>
            <select id="tag" name="tag" className={inputCls} value={tag} onChange={e => setTag(e.target.value)}><option value="">Whole list</option>{(list?.segments ?? []).map(t => <option key={t} value={t}>{t}</option>)}</select></div>
        </div>
        {showBranch && <div><label className={lbl} htmlFor="branchId">Branch</label>
          <select id="branchId" name="branchId" className={inputCls} value={branchId} onChange={e => setBranchId(e.target.value)}>
            <option value="">{restricted ? "Same as the contact list or agent" : "Same as the contact list or agent (or whole business)"}</option>
            {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
          <p className="mt-1 text-xs text-slate-500">Decides who can see this campaign and its results.</p></div>}
      </section>

      <section className={`${card} ${show(1)}`}>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className={lbl} htmlFor="windowStart">Call from</label><select id="windowStart" name="windowStart" className={inputCls} value={start} onChange={e => setStart(Number(e.target.value))}>{Array.from({ length: 12 }, (_, i) => 9 + i).map(h => <option key={h} value={h}>{hourLabel(h)}</option>)}</select></div>
          <div><label className={lbl} htmlFor="windowEnd">Stop calling at</label><select id="windowEnd" name="windowEnd" className={inputCls} value={end} onChange={e => setEnd(Number(e.target.value))}>{Array.from({ length: 12 }, (_, i) => 10 + i).map(h => <option key={h} value={h}>{hourLabel(h)}</option>)}</select></div>
        </div>
        <p className="text-xs text-slate-500">Times are IST. By law, calls are only placed between 9:00 AM and 9:00 PM; you can narrow this window but not widen it.</p>
        <fieldset><legend className={lbl}>Days of the week</legend><div className="flex flex-wrap gap-2">{DAYS.map((d, i) => (
          <label key={d} className={`cursor-pointer rounded-md border px-3 py-1.5 text-sm ${days.includes(i) ? "border-brand bg-brand text-white" : "border-slate-300 bg-white"}`}><input className="sr-only" type="checkbox" name="days" value={i} checked={days.includes(i)} onChange={() => toggleDay(i)} />{d}</label>))}</div></fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className={lbl} htmlFor="startsOn">Start date (optional)</label><input id="startsOn" name="startsOn" type="date" min={today} className={inputCls} value={startsOn} onChange={e => setStartsOn(e.target.value)} /></div>
          <div><label className={lbl} htmlFor="endsOn">End date (optional)</label><input id="endsOn" name="endsOn" type="date" min={startsOn || today} className={inputCls} value={endsOn} onChange={e => setEndsOn(e.target.value)} /></div>
        </div>
      </section>

      <section className={`${card} ${show(2)}`}>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className={lbl} htmlFor="maxAttempts">Attempts per contact</label><input id="maxAttempts" name="maxAttempts" type="number" min={1} max={5} className={inputCls} value={attempts} onChange={e => setAttempts(Number(e.target.value))} /></div>
          <div><label className={lbl} htmlFor="retryGapMinutes">Wait between attempts (minutes)</label><input id="retryGapMinutes" name="retryGapMinutes" type="number" min={15} max={1440} step={15} className={inputCls} value={gap} onChange={e => setGap(Number(e.target.value))} /></div>
        </div>
        <fieldset><legend className={lbl}>Try again when the call ended with</legend><div className="flex flex-wrap gap-3">{RETRY.map(([v, l]) => <label key={v} className="flex items-center gap-2 text-sm"><input type="checkbox" name="retryOutcomes" value={v} checked={retryOn.includes(v)} onChange={() => toggleRetry(v)} />{l}</label>)}</div></fieldset>
        <div><label className={lbl} htmlFor="concurrency">Calls at the same time</label>
          <input id="concurrency" name="concurrency" type="number" min={1} max={packMax} className={`${inputCls} sm:w-40`} value={concurrency} onChange={e => setConcurrency(Number(e.target.value))} />
          <p className="mt-1 text-xs text-slate-500">Your pack allows up to {packMax} at once across all campaigns.</p></div>
      </section>

      <section className={`${card} ${show(3)}`}>
        <h2 className="font-medium">Review</h2>
        <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          <Row k="Campaign" v={name || "—"} /><Row k="Agent" v={`${agent?.name ?? "—"} (v${agent?.currentVersion ?? "?"})`} /><Row k="List" v={`${list?.name ?? "—"}${tag ? ` · segment “${tag}”` : ""}`} />
          {showBranch && <Row k="Branch" v={branches.find(b => b.id === branchId)?.name ?? "Same as the contact list or agent"} />}
          <Row k="Window" v={`${hourLabel(start)} – ${hourLabel(end)} IST, ${days.map(d => DAYS[d]).join(", ")}`} /><Row k="Dates" v={`${startsOn || "as soon as started"} to ${endsOn || "no end date"}`} />
          <Row k="Retries" v={attempts > 1 ? `up to ${attempts} attempts, ${gap} min apart` : "single attempt"} /><Row k="Concurrency" v={String(concurrency)} />
        </dl>
        <div className="mt-2 flex items-end gap-3"><div><label className={lbl} htmlFor="minutes">Expected minutes per call</label><input id="minutes" type="number" min={0.5} max={30} step={0.5} className={`${inputCls} w-32`} value={minutes} onChange={e => setMinutes(Number(e.target.value))} /></div>
          <p className="pb-2 text-xs text-slate-500">Calls are billed per started minute at {inr(ratePaise)} / minute ({"excl."} GST).</p></div>
        <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-sm" aria-live="polite">
          {estErr ? <p className="text-red-700">{estErr}</p> : !est ? <p className="text-slate-500">Estimating…</p> : (
            <div className="space-y-1">
              <div className="flex justify-between"><span>{est.contacts.toLocaleString("en-IN")} contacts × {est.billedMinutesEach} min × {inr(est.ratePaise)}</span><b>{inr(est.totalPaise)} <span className="text-xs font-normal text-slate-500">excl. GST</span></b></div>
              <div className="flex justify-between text-slate-600"><span>GST at 18% (added on invoice)</span><span>{inr(est.gstPaise)}</span></div>
              <div className="flex justify-between"><span>Wallet balance</span><span>{inr(est.balancePaise)}</span></div>
              <div className={`flex justify-between font-medium ${est.sufficient ? "text-green-700" : "text-red-700"}`}><span>{est.sufficient ? "Balance after the campaign" : "Short by"}</span><span>{est.sufficient ? inr(est.balanceAfterPaise) : inr(est.shortfallPaise)}</span></div>
              {est.blockedByDnc > 0 && <p className="text-xs text-slate-500">{est.blockedByDnc} number(s) on do-not-contact lists are excluded.</p>}
              {!est.sufficient && <p className="text-xs text-red-700">Your wallet may run out before the campaign finishes. Calls stop automatically when the balance is used up; top up to keep going.</p>}
            </div>)}
        </div>
        {!!est?.missing?.length && (
          <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            <p className="font-medium">Some details the agent says are missing from this list</p>
            <ul className="mt-1 list-disc pl-5">{est.missing.map(m => <li key={m.key}>{m.key.replaceAll("_", " ")}: missing for {m.missing} of {est.contacts} people</li>)}</ul>
            <p className="mt-1">The agent skips a missing detail, which can sound odd. Add the column to your sheet and upload it again, or tick below to go ahead.</p>
            <label className="mt-2 flex items-center gap-2"><input type="checkbox" required={step === 3} /> Save anyway</label>
          </div>)}
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="startNow" value="1" /> Start calling as soon as it is saved</label>
      </section>

      {errors[step]?.length ? <p role="alert" className="text-sm text-red-700">{errors[step]![0]}</p> : null}
      <div className="flex justify-between gap-2">
        <button type="button" className={btnGhost} disabled={step === 0} onClick={() => setStep(step - 1)}>Back</button>
        {step < 3
          ? <button type="button" className={btn} disabled={(errors[step]?.length ?? 0) > 0} onClick={() => setStep(step + 1)}>Next</button>
          : <button className={btn} disabled={errors.slice(0, 3).some(e => e.length > 0) || !!estErr}>Save campaign</button>}
      </div>
    </form>
  );
}
const Row = ({ k, v }: { k: string; v: string }) => <div className="flex gap-2"><dt className="w-28 shrink-0 text-slate-500">{k}</dt><dd>{v}</dd></div>;
