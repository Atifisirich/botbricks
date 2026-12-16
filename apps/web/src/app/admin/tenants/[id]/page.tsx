import { requirePlatformAdminSession } from "@/lib/session";
import { formatInr } from "@botbricks/core";
import { notFound } from "next/navigation";
import { listPlivoNumbers, plivoEnv, type PlivoNumber } from "@botbricks/channels";
import { pool } from "@/lib/db";
import { NUMBER_DIRECTIONS, allottedNumbers, getTenantDetail, grantablePacks } from "@/lib/auth/admin";
import { Field, Page, btn, btnDanger, btnGhost, cardCls, inputCls, labelCls, one, th, type SP } from "@/lib/auth/ui";
import { addTenantNumberAction, adjustWalletAction, grantPackAction, removeTenantNumberAction, setFemaleTeluguAction, setKrispAction, setLlmAction, setShortCallAction, setTenantUsersAction, setNoiseCancelAction, setTenantConcurrencyAction, setTenantStatusAction, setTenantCallRateAction, setVoiceEngineAction, setPremiumAction, startImpersonationAction } from "../../actions";
import { PREMIUM_COMPANIES, type PremiumCompany } from "@botbricks/channels";

const premiumNames = (list: PremiumCompany[]) => list.length ? PREMIUM_COMPANIES.filter(p => list.includes(p.id)).map(p => p.label).join(", ") : "none";
import Tabs from "@/components/Tabs";
import Link from "next/link";
import { businessTabs } from "@/app/studio/businesses/business-tabs";

export const dynamic = "force-dynamic";
const inr = (p: number | string) => formatInr(p);
const day = (d: Date | string) => new Date(d).toISOString().slice(0, 10);
const numbersBought = (s: { extra_landlines?: number; mobile_numbers?: number }) =>
  [s.extra_landlines ? `${s.extra_landlines} landline` : "", s.mobile_numbers ? `${s.mobile_numbers} mobile` : ""].filter(Boolean).join(", ") || "None";

/** Numbers rented on Plivo, or why they could not be read. */
async function plivoNumbers(): Promise<{ numbers: PlivoNumber[]; error?: string }> {
  const env = plivoEnv();
  if (!env) return { numbers: [], error: "Plivo is not connected: add PLIVO_AUTH_ID and PLIVO_AUTH_TOKEN in Vercel." };
  try { return { numbers: await listPlivoNumbers(env) }; } catch (e) { return { numbers: [], error: (e as Error).message }; }
}

export default async function TenantDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  await requirePlatformAdminSession();   // layouts are not re-run on client navigation: every page checks itself
  const { id } = await params; const sp = await searchParams;
  const [d, packs, plivo, allotted] = await Promise.all([getTenantDetail(pool, id), grantablePacks(pool), plivoNumbers(), allottedNumbers(pool)]);
  if (!d) notFound();
  const t = d.tenant;
  const calling = d.entitlements.find(e => e.product_slug === "calling");
  const used = (type: string) => d.numbers.filter(n => n.number_type === type).length;
  const free = plivo.numbers.filter(n => !allotted.has(n.e164));
  const taken = plivo.numbers.filter(n => allotted.has(n.e164));
  // The plan override is only asked for when a free number's type has no allowance left.
  const needsOverride = free.some(n => used(n.numberType) >= Number((n.numberType === "mobile" ? calling?.max_mobiles : calling?.max_landlines) ?? 0));
  // Arriving from the business's tabs shows one part; without a tab (after saving) everything is shown.
  const tab = one(sp.tab), wallet = tab !== "setup", setup = tab !== "wallet";
  const label = (n: PlivoNumber) => `${n.e164} (${n.numberType}${n.region ? `, ${n.region}` : ""}${n.alias ? `, ${n.alias}` : ""})`;
  return (
    <Page nav={false} title={t.name} subtitle={`${t.category_name ?? "No category"} · state ${t.state_code ?? "?"} · GSTIN ${t.gstin ?? "none"} · status ${t.status}`} flash={{ error: one(sp.error), ok: one(sp.ok) }}>
      <div className="mb-4">
        <Link href={`/studio/businesses/${id}`} className="text-sm text-brand">← Back to {t.name}</Link>
        <div className="mt-2"><Tabs label="About this business" tabs={businessTabs(id, true)} current={tab ? `/admin/tenants/${id}?tab=${tab}` : ""} /></div>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {setup && <section className={cardCls}><h2 className="mb-2 font-medium">Status</h2>
          <div className="flex flex-wrap gap-2">{(["active", "suspended", "expired"] as const).filter(s => s !== t.status).map(s => (
            <form key={s} action={setTenantStatusAction}><input type="hidden" name="tenantId" value={id} /><input type="hidden" name="status" value={s} /><button className={s === "active" ? btn : btnDanger}>Set {s}</button></form>))}</div>
          <form action={startImpersonationAction} className="mt-3"><input type="hidden" name="tenantId" value={id} /><button className={btnGhost}>Work inside this business</button></form>
          <p className="mt-1 text-xs text-slate-500">A bar stays on every page while you are inside, and each change is recorded.</p></section>}

        {wallet && <section className={cardCls}><h2 className="mb-2 font-medium">Wallet: {d.wallet ? inr(d.wallet.balance_paise) : "none"}</h2>
          <form action={adjustWalletAction} className="space-y-2"><input type="hidden" name="tenantId" value={id} />
            <div className="flex gap-2"><select name="direction" className={`${inputCls} !w-28`}><option value="credit">Credit</option><option value="debit">Debit</option></select><Field label="Amount (Rs)" name="amount" required placeholder="500.00" /></div>
            <Field label="Reason (audited)" name="reason" required />
            <button className={btn}>Apply adjustment</button></form></section>}
      </div>

      {wallet && <section className={`${cardCls} mt-4`}><h2 className="mb-2 font-medium">Subscriptions and entitlements</h2>
        <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><th className={th}>Product</th><th className={th}>Pack</th><th className={th}>Extra agents</th><th className={th}>Numbers bought</th><th className={th}>Term</th><th className={th}>Status</th></tr></thead>
          <tbody>{d.subscriptions.map(s => <tr key={s.id} className="border-t"><td className="py-1">{s.product}</td><td>{s.pack}</td><td>{s.extra_agents}</td><td>{numbersBought(s)}</td><td>{day(s.starts_at)} to {day(s.ends_at)}</td><td>{s.status}</td></tr>)}
            {d.subscriptions.length === 0 && <tr><td colSpan={6} className="py-2 text-slate-500">No subscriptions.</td></tr>}</tbody></table></div>
        {d.entitlements.map(e => <p key={e.product} className="mt-2 text-xs text-slate-600">{e.product}: {e.max_active_agents} agents, {e.max_users} users, {e.max_concurrent} concurrent{e.max_landlines || e.max_mobiles ? `, numbers: ${e.max_landlines} landline, ${e.max_mobiles} mobile` : ""}{e.expires_at ? `, expires ${day(e.expires_at)}` : ""}</p>)}
        <form action={grantPackAction} className="mt-4 grid gap-2 border-t pt-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <input type="hidden" name="tenantId" value={id} />
          <div><label className={labelCls} htmlFor="packId">Grant a pack without payment (one year)</label>
            <select id="packId" name="packId" required className={inputCls} defaultValue="">
              <option value="" disabled>Choose a pack…</option>
              {packs.map(p => <option key={p.id} value={p.id}>{p.product}: {p.name} ({inr(p.price_paise)})</option>)}
            </select></div>
          <Field label="Reason (audited)" name="reason" required placeholder="Owner testing" />
          <button className={btn}>Grant pack</button>
        </form></section>}
      {setup && <>

      <section className={`${cardCls} mt-4`}><h2 className="mb-1 font-medium">Calls at the same time: {d.concurrency ?? calling?.max_concurrent ?? 1}</h2>
        <p className="mb-2 text-xs text-slate-500">The most calls this business can have in progress at once, across all its campaigns. It chooses a number up to this for each campaign. Leave empty to use its pack&apos;s limit ({calling?.max_concurrent ?? "no pack"}). All businesses together are also limited by the platform total (20 unless GLOBAL_CALL_LIMIT is set).</p>
        <form action={setTenantConcurrencyAction} className="flex flex-wrap items-end gap-2"><input type="hidden" name="tenantId" value={id} />
          <div><label className={labelCls} htmlFor="limit">Limit for this business</label>
            <input id="limit" name="limit" type="number" min={1} max={1000} className={`${inputCls} !w-32`} defaultValue={d.concurrency ?? ""} key={d.concurrency ?? "pack"} placeholder="Pack" /></div>
          <button className={btn}>Save</button></form></section>

      <section className={`${cardCls} mt-4`}><h2 className="mb-1 font-medium">Call rate: Rs {((d.callRate.ownPaise ?? d.callRate.defaultPaise) / 100).toFixed(2)} a minute + GST</h2>
        <p className="mb-2 text-xs text-slate-500">What this business pays per call minute, before 18% GST. Leave empty to use the platform rate (Rs {(d.callRate.defaultPaise / 100).toFixed(2)}). Applies to calls that finish from now on. Only you can change it.</p>
        <form action={setTenantCallRateAction} className="flex flex-wrap items-end gap-2"><input type="hidden" name="tenantId" value={id} />
          <div><label className={labelCls} htmlFor="rateRupees">Rs per minute, before GST</label>
            <input id="rateRupees" name="rateRupees" inputMode="decimal" className={`${inputCls} !w-32`} defaultValue={d.callRate.ownPaise == null ? "" : (d.callRate.ownPaise / 100).toFixed(2)} key={d.callRate.ownPaise ?? "platform"} placeholder={(d.callRate.defaultPaise / 100).toFixed(2)} /></div>
          <button className={btn}>Save</button></form></section>

      <section className={`${cardCls} mt-4`}><h2 className="mb-1 font-medium">Team members: {d.seats} of {d.entitlements[0]?.max_users ?? "-"} used</h2>
        <p className="mb-2 text-xs text-slate-500">How many people this business can have on its team, open invitations included. Their admin invites people from the Team page and picks a role: admin, agent manager (dashboards and follow-ups) or viewer (look only). Applies at once.</p>
        <form action={setTenantUsersAction} className="flex flex-wrap items-end gap-2"><input type="hidden" name="tenantId" value={id} />
          <div><label className={labelCls} htmlFor="maxUsers">People allowed</label>
            <input id="maxUsers" name="limit" type="number" min={1} max={1000} className={`${inputCls} !w-24`} defaultValue={d.entitlements[0]?.max_users ?? 3} key={`u${d.entitlements[0]?.max_users ?? ""}`} /></div>
          <button className={btn}>Save</button></form></section>

      <section className={`${cardCls} mt-4`}><h2 className="mb-1 font-medium">AI model: {d.llm === "gemini" ? "Google Gemini" : d.llm === "gemini-notes" ? "Sarvam talks, Gemini reads the call" : d.llm === "sarvam-105b-conversations" ? "Sarvam 105B Conversations" : "Sarvam 105B"}</h2>
        <p className="mb-2 text-xs text-slate-500">Which AI writes the agent&apos;s replies on this business&apos;s calls, and which reads each call afterwards to fill in the result. Hearing and the voice do not change. Gemini needs the Gemini key set on the voice server; without it calls stay on Sarvam. Applies from the next call, test calls included.</p>
        <form action={setLlmAction} className="flex flex-wrap items-end gap-2"><input type="hidden" name="tenantId" value={id} />
          <div><label className={labelCls} htmlFor="llm">AI model</label>
            <select id="llm" name="model" className={inputCls} defaultValue={d.llm} key={d.llm}>
              <option value="sarvam-105b">Sarvam 105B (default)</option>
              <option value="sarvam-105b-conversations">Sarvam 105B Conversations</option>
              <option value="gemini-notes">Sarvam 105B talks, Gemini reads the call afterwards</option>
              <option value="gemini">Google Gemini for both</option>
            </select></div>
          <button className={btn}>Save</button></form></section>

      <section className={`${cardCls} mt-4`}><h2 className="mb-1 font-medium">Short calls: {d.shortCall ? `under ${d.shortCall.seconds} seconds cost Rs ${(d.shortCall.paise / 100).toFixed(2)} + GST` : "charged at the normal rate"}</h2>
        <p className="mb-2 text-xs text-slate-500">An answered call shorter than this is charged this amount instead of the per-minute rate (never more than the normal charge). Leave the price empty to charge short calls at the normal rate. Applies to calls that finish from now on.</p>
        <form action={setShortCallAction} className="flex flex-wrap items-end gap-2"><input type="hidden" name="tenantId" value={id} />
          <div><label className={labelCls} htmlFor="scSeconds">Shorter than (seconds)</label>
            <input id="scSeconds" name="seconds" type="number" min={5} max={59} className={`${inputCls} !w-24`} defaultValue={d.shortCall?.seconds ?? 30} key={`s${d.shortCall?.seconds ?? "none"}`} /></div>
          <div><label className={labelCls} htmlFor="scRupees">Rs per call, before GST</label>
            <input id="scRupees" name="rupees" inputMode="decimal" className={`${inputCls} !w-28`} defaultValue={d.shortCall ? (d.shortCall.paise / 100).toFixed(2) : ""} key={`r${d.shortCall?.paise ?? "none"}`} placeholder="e.g. 3.00" /></div>
          <button className={btn}>Save</button></form></section>

      <section className={`${cardCls} mt-4`}><h2 className="mb-1 font-medium">Voice engine: {(d.voiceEngine ?? d.voiceEngineDefault) === "sarvam" ? "Sarvam" : "Plivo"}</h2>
        <p className="mb-2 text-xs text-slate-500">Plivo is the cheaper voice. Sarvam has many more voices and styles. Calls go over Plivo phone lines either way, and what this client pays does not change.</p>
        <form action={setVoiceEngineAction} className="flex flex-wrap items-end gap-2"><input type="hidden" name="tenantId" value={id} />
          <div><label className={labelCls} htmlFor="engine">Voices for this client</label>
            <select id="engine" name="engine" className={inputCls} defaultValue={d.voiceEngine ?? "default"} key={d.voiceEngine ?? "default"}>
              <option value="default">Platform default ({d.voiceEngineDefault === "sarvam" ? "Sarvam" : "Plivo"})</option>
              <option value="plivo">Plivo</option><option value="sarvam">Sarvam</option>
            </select></div>
          <button className={btn}>Save</button></form></section>

      <section className={`${cardCls} mt-4`}><h2 className="mb-1 font-medium">Premium voices: {premiumNames(d.premium ?? d.premiumDefault)}</h2>
        <p className="mb-2 text-xs text-slate-500">The premium voice companies this client&apos;s agents may use. Each one ticked shows as its own choice beside Standard in the agent builder. The client never sees the company&apos;s name. Premium 1 is ElevenLabs (about Rs 3.80 per 1,000 characters), Premium 2 Cartesia (about Rs 4.75), Premium 3 Inworld (about Rs 1.40 on TTS-2 Flash). An agent using a company you untick speaks with a standard voice of the same gender. If a company cannot be reached on a call, a standard voice takes over. Applies from the next call.</p>
        <form action={setPremiumAction} className="flex flex-wrap items-center gap-4" key={JSON.stringify(d.premium)}><input type="hidden" name="tenantId" value={id} />
          {PREMIUM_COMPANIES.map(p => (
            <label key={p.id} className="flex items-center gap-2 text-sm"><input type="checkbox" name="premium" value={p.id} defaultChecked={(d.premium ?? d.premiumDefault).includes(p.id)} /> {p.label}: {p.company}</label>
          ))}
          <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" name="useDefault" defaultChecked={d.premium === null} /> Use the platform default ({premiumNames(d.premiumDefault)})</label>
          <button className={btn}>Save</button></form></section>

      <section className={`${cardCls} mt-4`}><h2 className="mb-1 font-medium">Background noise cancellation: {d.noiseCancel == null ? "Off" : `On, strength ${d.noiseCancel}`}</h2>
        <p className="mb-2 text-xs text-slate-500">Plivo removes background noise and background voices (TV, traffic, people talking nearby) from the caller&apos;s side before the agent hears it. Included in Plivo&apos;s price. Strength 60 to 70 for quiet homes, 70 to 85 for most calls, 85 to 100 for very noisy places; too high can make voices sound distorted. Applies from the next call.</p>
        <form action={setNoiseCancelAction} className="flex flex-wrap items-end gap-2"><input type="hidden" name="tenantId" value={id} />
          <div><label className={labelCls} htmlFor="ncLevel">Strength (60 to 100)</label>
            <input id="ncLevel" name="level" type="number" min={60} max={100} step={1} className={`${inputCls} !w-28`} defaultValue={d.noiseCancel ?? 85} key={d.noiseCancel ?? "off"} /></div>
          <button className={btn}>{d.noiseCancel == null ? "Switch on" : "Save strength"}</button></form>
        {d.noiseCancel != null && <form action={setNoiseCancelAction} className="mt-2"><input type="hidden" name="tenantId" value={id} /><input type="hidden" name="level" value="off" /><button className={btnDanger}>Switch off</button></form>}</section>

      <section className={`${cardCls} mt-4`}><h2 className="mb-1 font-medium">Krisp background voice removal: {d.krisp ? "On" : "Off"}</h2>
        <p className="mb-2 text-xs text-slate-500">Krisp removes other people&apos;s voices (TV, family, a video playing) and noise from the caller&apos;s side, keeping only the person on the phone. Stronger than Plivo&apos;s cancellation. Costs about Rs 0.29 per call minute, paid by you. Krisp&apos;s servers are in the US, so replies come about 0.2 to 0.3 seconds later. Up to 10 calls at once on your Krisp plan; any more carry on without it. Needs the Krisp key set on the voice server. Applies from the next call.</p>
        <form action={setKrispAction}><input type="hidden" name="tenantId" value={id} /><input type="hidden" name="on" value={d.krisp ? "false" : "true"} /><button className={d.krisp ? btnDanger : btn}>{d.krisp ? "Switch off" : "Switch on"}</button></form></section>

      <section className={`${cardCls} mt-4`}><h2 className="mb-1 font-medium">Female Telugu voices: {d.femaleTelugu ? "On" : "Off"}</h2>
        <p className="mb-2 text-xs text-slate-500">These come from Sarvam and cost about Rs 0.60 more per call minute than the other voices. When off, this client cannot choose them and agents already using one speak with the automatic voice. Applies to calls through your own pipeline.</p>
        <form action={setFemaleTeluguAction}><input type="hidden" name="tenantId" value={id} /><input type="hidden" name="on" value={d.femaleTelugu ? "false" : "true"} /><button className={d.femaleTelugu ? btnDanger : btn}>{d.femaleTelugu ? "Switch off" : "Switch on"}</button></form></section>

      <section className={`${cardCls} mt-4`}><h2 className="mb-1 font-medium">Phone numbers</h2>
        <p className="mb-2 text-xs text-slate-500">{calling ? `The calling plan allows ${calling.max_landlines} landline and ${calling.max_mobiles} mobile number(s). In use: ${used("landline")} landline, ${used("mobile")} mobile.` : "No calling plan: any number added here is over the allowance."} Pick from the numbers you have bought on Plivo. This business's calls then go out from its allotted number.</p>
        <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><th className={th}>Number</th><th className={th}>Type</th><th className={th}>Provider</th><th className={th}>Direction</th><th className={th}>Agent</th><th className={th} /></tr></thead>
          <tbody>{d.numbers.map(n => <tr key={n.id} className="border-t"><td className="py-1 font-mono">{n.e164}</td><td>{n.number_type}</td><td>{n.provider}</td><td>{n.direction}</td><td>{n.agent_name ?? "Not attached"}</td>
            <td className="text-right"><form action={removeTenantNumberAction}><input type="hidden" name="tenantId" value={id} /><input type="hidden" name="numberId" value={n.id} /><button className={btnDanger}>Remove</button></form></td></tr>)}
            {d.numbers.length === 0 && <tr><td colSpan={6} className="py-2 text-slate-500">No numbers.</td></tr>}</tbody></table></div>
        {plivo.error ? <p role="alert" className="mt-3 border-t pt-3 text-sm text-red-700">{plivo.error}</p>
        : free.length === 0 ? <p className="mt-3 border-t pt-3 text-sm text-slate-500">{plivo.numbers.length === 0 ? "No numbers on your Plivo account yet. Buy one in Plivo, then reload this page." : "Every number on your Plivo account is already allotted. Buy another in Plivo, or remove one from the business using it."}</p>
        : <form action={addTenantNumberAction} className="mt-3 flex flex-wrap items-end gap-2 border-t pt-3">
          <input type="hidden" name="tenantId" value={id} />
          <div><label className={labelCls} htmlFor="e164">Number from Plivo ({free.length} free)</label>
            <select id="e164" name="e164" required className={inputCls} defaultValue="">
              <option value="" disabled>Choose a number…</option>
              {free.map(n => <option key={n.e164} value={n.e164}>{label(n)}</option>)}
            </select></div>
          <div><label className={labelCls} htmlFor="direction">Direction</label><select id="direction" name="direction" className={inputCls}>{NUMBER_DIRECTIONS.map(p => <option key={p} value={p}>{p}</option>)}</select></div>
          {needsOverride && <>
            <label className="text-sm"><input type="checkbox" name="overAllowance" /> Over the plan&apos;s allowance</label>
            <Field label="Reason (if over)" name="reason" placeholder="Owner testing" /></>}
          <button className={btn}>Allot number</button>
        </form>}
        {taken.length > 0 && <p className="mt-2 text-xs text-slate-500">Already allotted: {taken.map(n => `${n.e164} to ${allotted.get(n.e164)}`).join("; ")}.</p>}</section>

      </>}
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        {setup && <section className={cardCls}><h2 className="mb-2 font-medium">Members</h2><ul className="text-sm">{d.members.map(m => <li key={m.user_id} className="border-t py-1">{m.full_name || m.email || m.user_id} <span className="text-slate-500">({m.role})</span></li>)}</ul></section>}
        {wallet && <section className={cardCls}><h2 className="mb-2 font-medium">Recent wallet activity</h2><ul className="text-sm">{d.transactions.map(x => <li key={x.id} className="border-t py-1">{day(x.created_at)} {x.kind} <b>{inr(x.amount_paise)}</b> <span className="text-slate-500">balance {x.balance_after_paise == null ? "" : inr(x.balance_after_paise)}</span></li>)}</ul></section>}
      </div>
    </Page>
  );
}
