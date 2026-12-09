import { createHash } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getSession } from "@/lib/session";
import { getAgent, listVoices, providerLanguages, voicePlans } from "@/lib/agents/store";
import { query } from "@/lib/db";
import { removeKnowledgeAction, setStatusAction, uploadKnowledgeAction } from "../actions";
import { Banner } from "../ui";
import BuilderForm, { type BuilderInitial } from "./builder-form";
import TestPanel from "./test-panel";
import CallMyPhone from "./call-my-phone";
import AiPanel from "./ai-panel";
import { ruleFor } from "@botbricks/channels";
import { contactVars } from "@/lib/agents/contact-vars";
import { femaleTeluguAllowed, voiceEngineFor } from "@botbricks/jobs";
import { languageVoiceOptions } from "@botbricks/channels";
import { actRank, chartsFor, columnVarsIn, LANGUAGES } from "@/lib/agents/constants";
import { getTenantRate } from "@/lib/campaigns/service";
import { pool } from "@/lib/db";
import AgentWhatsAppToggle from "@/app/whatsapp/AgentWhatsAppToggle";
import BusinessView from "./business-view";
import ApprovalPanel from "@/components/studio/ApprovalPanel";
import { latestReview } from "@/lib/studio";

export const dynamic = "force-dynamic";
// The AI panel writes long scripts, which can take a couple of minutes.
export const maxDuration = 300;

export default async function AgentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string; ok?: string; error?: string; ai?: string }> }) {
  const [{ id }, sp, s] = await Promise.all([params, searchParams, getSession()]);
  const agent = await getAgent(s.tenantId, id, s.branchIds); // tenant-scoped: another tenant's id is simply "not found"
  if (!agent) notFound();
  // The builder is the platform team's; a business gets the read-only view with approval.
  if (!s.isTeam) return <BusinessView s={s} agent={agent} msg={sp.msg ?? sp.ok} error={sp.error} />;
  const review = await latestReview(pool, s.tenantId, { agentId: agent.id });
  const live = (await query<{ live_version: number | null }>("select live_version from agents where id=$1 and tenant_id=$2", [agent.id, s.tenantId]))[0]?.live_version ?? null;
  const [voices, langs, tenant, vars, rate] = await Promise.all([listVoices(s.tenantId), providerLanguages(), query<{ name: string }>("select name from tenants where id=$1", [s.tenantId]), contactVars(s.tenantId, s.branchIds), getTenantRate(pool, s.tenantId)]);
  const engine = await voiceEngineFor(pool, s.tenantId);
  const femaleTelugu = await femaleTeluguAllowed(pool, s.tenantId);
  const voiceOptions = (process.env.VOICE_PROVIDER || "").trim().toLowerCase() === "pipeline" ? Object.fromEntries(LANGUAGES.map(l => [l.code, languageVoiceOptions(l.code, engine, femaleTelugu)])) : null;
  const readOnly = s.role === "viewer", isLive = agent.status === "active" || agent.status === "paused";
  const c = agent.config;
  const initial: BuilderInitial = {
    name: agent.name, job: c.job, description: agent.description ?? "", voiceId: c.voiceId ?? "", languages: c.languages, openingLine: c.openingLine, instructions: c.instructions,
    overview: c.overview ?? "", style: c.style ?? "", rules: c.rules ?? "",
    // Older agents have no saved details: suggest the ones their script already uses.
    details: c.details ?? columnVarsIn(c.openingLine, c.instructions, c.overview ?? "", c.style ?? "", c.rules ?? "").map(k => ({ key: k, label: k.replaceAll("_", " "), example: vars.sample?.custom[k] ?? "" })),
    resultRules: Object.fromEntries(c.outcomes.map(o => { const r = ruleFor(o, c.resultRules); return [o, { group: r.group, when: r.when, notWhen: r.notWhen ?? "", proof: r.proof }]; })), voiceTuning: c.voiceTuning ?? {}, languageVoices: c.languageVoices ?? {}, knowledgeText: agent.knowledgeText, fields: agent.fields.map(f => ({ ...f, required: !!f.required })), outcomes: c.outcomes, transferNumber: c.transferNumber ?? "", voicemail: c.voicemail, maxDurationSec: c.maxDurationSec,
  };
  // Anything the builder shows has changed (a saved suggestion, say), so it must start again from the saved values.
  const aiApplied = (await query<{ n: number }>("select count(*)::int n from audit_logs where tenant_id=$1 and action='agent.ai_apply' and target_id=$2", [s.tenantId, agent.id]))[0]?.n ?? 0;
  const revision = createHash("sha1").update(JSON.stringify([agent.currentVersion, aiApplied, c.openingLine, c.instructions, c.style, c.rules])).digest("hex");
  const showAi = !readOnly && agent.status !== "archived";
  const tried = (await query<{ n: number }>("select count(*)::int n from conversations where tenant_id=$1 and agent_id=$2", [s.tenantId, agent.id]))[0]?.n ?? 0;
  const steps: { label: string; done: boolean; href: string }[] = [
    { label: "Details needed", done: initial.details.length > 0, href: "#details" },
    { label: "Results and rules", done: Object.keys(c.resultRules ?? {}).length > 0, href: "#results" },
    { label: "Script", done: !!c.instructions.trim(), href: "#script" },
    { label: "Test call", done: tried > 0, href: "#rehearse" },
    { label: "Approved", done: review?.status === "approved" || review?.status === "live" || !!live, href: "#approval-h" },
    { label: "Switched on", done: agent.status === "active", href: "#top" },
  ];
  const badge = agent.status === "active" ? "bg-green-100 text-green-800" : agent.status === "paused" ? "bg-amber-100 text-amber-800" : "bg-slate-200 text-slate-700";
  return (
    <main id="top" className={`mx-auto grid grid-cols-[minmax(0,1fr)] gap-6 p-4 sm:p-6 ${showAi ? "max-w-7xl lg:grid-cols-[minmax(0,1fr)_24rem] lg:grid-rows-[auto_1fr]" : "max-w-4xl"}`}>
      <div>
        <Link href="/agents" className="text-sm text-brand">← Calling Agents</Link>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold">{agent.name} <span className={`ml-2 rounded px-2 py-0.5 align-middle text-xs font-normal ${badge}`}>{agent.status}</span>
            <span className="ml-2 align-middle text-xs font-normal text-slate-500">version {agent.currentVersion}</span></h1>
          {!readOnly && agent.status !== "archived" && (agent.status === "active" || (agent.status === "paused" && live)) && (
            <form action={setStatusAction}><input type="hidden" name="agentId" value={agent.id} /><input type="hidden" name="back" value="detail" /><input type="hidden" name="to" value={agent.status === "active" ? "paused" : "active"} />
              <button className={`rounded-md px-4 py-2 text-sm font-medium ${agent.status === "active" ? "border border-amber-400 text-amber-800 hover:bg-amber-50" : "bg-green-600 text-white hover:bg-green-700"}`}>{agent.status === "active" ? "Pause agent" : "Switch on again"}</button></form>
          )}
        </div>
        <Banner msg={sp.msg ?? sp.ok} error={sp.error} />
        <nav aria-label="Setup steps" className="mt-3">
          <ol className="flex flex-wrap gap-2 text-sm">
            {steps.map((x, i) => (
              <li key={x.label}><a href={x.href} className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 ${x.done ? "border-green-300 bg-green-50 text-green-800" : "border-slate-300 bg-white text-slate-700 hover:border-brand"}`}>
                <span aria-hidden>{x.done ? "✓" : i + 1}</span>{x.label}<span className="sr-only">{x.done ? " (done)" : " (to do)"}</span></a></li>))}
          </ol>
        </nav>
      </div>

      {/* Under the title on a phone, down the right side on a wide screen. */}
      {showAi && <aside className="lg:col-start-2 lg:row-span-2 lg:row-start-1"><div className="lg:sticky lg:top-4"><AiPanel agentId={agent.id} isLive={isLive} isNew={!c.instructions.trim()} tested={tried > 0} focus={sp.ai === "1"} /></div></aside>}

      <div className="min-w-0 space-y-6">

      {!readOnly && agent.status !== "archived" && <ApprovalPanel kind="agent" id={agent.id} review={review} currentVersion={agent.currentVersion} liveVersion={live} on={agent.status === "active"} testedHint="Needs a finished test call made after your last change." />}

      <section className="rounded-lg border border-slate-200 bg-white p-4 text-sm shadow-sm sm:p-5" aria-labelledby="see-h">
        <h2 id="see-h" className="text-lg font-medium">What you will see after the calls</h2>
        <p className="mt-1 text-slate-600">{c.dashboard?.goal || (showAi ? "Tell the AI what you want to see, and it shapes the questions and this dashboard to match." : "This dashboard is made from the agent's results and answers.")}</p>
        <dl className="mt-3 grid gap-x-3 gap-y-1 sm:grid-cols-[auto_1fr]">
          <dt className="text-slate-500">To-do list, in order</dt>
          <dd>{c.outcomes.filter(o => ruleFor(o, c.resultRules).group !== "closed").sort((a, b) => actRank(a, c.outcomes, !!c.dashboard) - actRank(b, c.outcomes, !!c.dashboard)).join(", ") || "Nothing yet"}</dd>
          <dt className="text-slate-500">Closed</dt>
          <dd>{c.outcomes.filter(o => ruleFor(o, c.resultRules).group === "closed").join(", ") || "Nothing yet"}</dd>
          <dt className="text-slate-500">Charts</dt>
          <dd>{chartsFor(c.dashboard, agent.fields, c.details).map(x => x.label).join(", ") || "None yet"}</dd>
        </dl>
      </section>

      <BuilderForm key={revision} agentId={agent.id} initial={initial} voices={voices} providerLanguages={langs} readOnly={readOnly} isLive={isLive} businessName={tenant[0]?.name ?? ""} voicePlans={voicePlans(voices, LANGUAGES.filter(l => l.code !== "ur").map(l => l.code), engine)} voiceEngine={engine} voiceOptions={voiceOptions} contactColumns={vars.columns} sampleContact={vars.sample} />

      <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <h2 className="text-lg font-medium">Uploaded documents</h2>
        <p className="mt-1 text-sm text-slate-600">PDF, DOCX or TXT up to 4 MB. We read the text on our servers and add it to the knowledge base straight away. The agent can use at most 12,000 characters in total: your pasted text comes first, then documents in the order added. On a live agent, each change creates a new version; running campaigns keep the knowledge they started with.</p>
        <KnowledgeMeter budget={agent.knowledgeBudget} />
        {agent.knowledgeDocs.length > 0 && <ul className="mt-3 divide-y divide-slate-100 text-sm">{agent.knowledgeDocs.map(d => (
          <li key={d.id} className="flex items-center justify-between gap-3 py-2"><span>{d.title} <span className="text-xs text-slate-500">({d.chars.toLocaleString()} characters)</span></span>
            {!readOnly && <form action={removeKnowledgeAction}><input type="hidden" name="agentId" value={agent.id} /><input type="hidden" name="docId" value={d.id} /><button className="text-red-700 hover:underline">Remove</button></form>}</li>))}</ul>}
        {!readOnly && <form action={uploadKnowledgeAction} className="mt-3 flex flex-wrap items-center gap-3">
          <input type="hidden" name="agentId" value={agent.id} />
          <input type="file" name="file" accept=".pdf,.docx,.txt" required className="text-sm" aria-label="Knowledge document" />
          <button className="rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50">Upload</button></form>}
      </section>

      <div id="rehearse" className="scroll-mt-4 space-y-6">
      {!readOnly && agent.status !== "paused" && agent.status !== "archived" && (
        <CallMyPhone agentId={agent.id} columns={columnVarsIn(c.openingLine, c.instructions, c.overview ?? "", c.style ?? "", c.rules ?? "")} sample={{ ...vars.sample?.custom, ...Object.fromEntries(initial.details.filter(d => d.example).map(d => [d.key, d.example])) }} ratePaise={rate.ratePaise} anyHour={s.isPlatformAdmin} />
      )}

      <TestPanel agentId={agent.id} disabled={readOnly} />
      </div>

      <AgentWhatsAppToggle tenantId={s.tenantId} agentId={agent.id} readOnly={readOnly || agent.status === "archived"} />

      <section className="rounded-lg border border-slate-200 bg-white p-4 text-sm shadow-sm sm:p-5">
        <h2 className="text-lg font-medium">Version history</h2>
        <ul className="mt-2 space-y-1 text-slate-600">{agent.versions.map(v => <li key={v.version}>Version {v.version} · {new Date(v.createdAt).toLocaleString("en-IN")}{v.version === agent.currentVersion ? " (current)" : ""}</li>)}</ul>
      </section>
      </div>
    </main>
  );
}

function KnowledgeMeter({ budget }: { budget: import("@/lib/agents/knowledge").KnowledgeBudget }) {
  const limit = 12_000, pct = Math.min(100, Math.round((budget.usedChars / limit) * 100));
  return (
    <div className="mt-3 text-sm" role="status">
      <div className="h-2 w-full overflow-hidden rounded bg-slate-100"><div className={`h-2 ${budget.truncated ? "bg-amber-500" : "bg-green-600"}`} style={{ width: `${pct}%` }} /></div>
      <p className="mt-1 text-xs text-slate-600">{budget.usedChars.toLocaleString()} of {limit.toLocaleString()} characters used by the agent ({budget.totalChars.toLocaleString()} added in total).</p>
      {budget.truncated && <div className="mt-2 rounded border border-amber-300 bg-amber-50 p-2 text-amber-900">
        <p className="font-medium">Too much knowledge: the agent can only use the first 12,000 characters.</p>
        <ul className="mt-1 list-disc pl-5 text-xs">{budget.items.filter(i => i.status !== "full").map((i, n) => <li key={n}>{i.title}: {i.status === "dropped" ? "not used at all" : `only the first ${i.kept.toLocaleString()} of ${i.chars.toLocaleString()} characters are used`}</li>)}</ul>
        <p className="mt-1 text-xs">Shorten your text or remove a document to keep everything.</p></div>}
    </div>);
}
