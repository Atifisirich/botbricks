import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { AGENT_SLOTS, canActivateAgent, type Entitlement } from "@botbricks/core";
import { femaleTeluguAllowed, voiceEngineFor } from "@botbricks/jobs";
import { needsFemaleTelugu, plivoEngineVoice, MockVoiceProvider, pipelineVoices, sarvamEngineVoice, voiceForLanguage, voiceLabel, sarvamVoices, type VoiceEngine, type VoiceInfo, type VoiceProvider } from "@botbricks/channels";
import { pool } from "../db";
import { assembleKnowledge, type KnowledgeBudget } from "./knowledge";
import { branchAllowed, branchCond, chooseBranch, type BranchIds } from "../auth/branch";
import { AppError, assertCanWrite, fillBusinessName, normalizeAgentInput, ensureDisclosure, type AgentConfig, type AgentInput, type FieldInput, type Role } from "./schema";

/** Who is acting. Always built from the session, never from request input. */
export interface Ctx { tenantId: string; userId: string; role: Role; /** memberships.branch_ids; empty/undefined = all branches */ branchIds?: string[] }

export type AgentStatus = "draft" | "active" | "paused" | "archived";
export interface AgentRow { id: string; name: string; description: string | null; status: AgentStatus; currentVersion: number; templateId: string | null; createdAt: string }
export interface AgentDetail extends AgentRow { config: AgentConfig; fields: FieldInput[]; knowledgeText: string; knowledgeDocs: { id: string; title: string; source: string | null; chars: number }[]; versions: { version: number; createdAt: string }[]; knowledgeBudget: KnowledgeBudget; stamp: string }

/** One shared provider instance for the app (mock for now; swap by config later). */
const g = globalThis as unknown as { __bbVoice?: VoiceProvider };
export const getVoiceProvider = (): VoiceProvider => g.__bbVoice ?? (g.__bbVoice = new MockVoiceProvider());
/** Voices the builder offers: the live provider's, so the choice reaches real calls; mock otherwise. */
export const listVoices = async (tenantId?: string): Promise<VoiceInfo[]> => {
  const live = (process.env.VOICE_PROVIDER || "mock").trim().toLowerCase();
  if (live === "pipeline") {
    const voices = pipelineVoices({ femaleTelugu: tenantId ? await femaleTeluguAllowed(pool, tenantId) : false });
    if (tenantId && (await voiceEngineFor(pool, tenantId)) === "sarvam") return voices.map(v => v.id === "sarvam-default" ? { ...v, name: "Automatic (same gender in every language)" } : v);
    return voices;
  }
  if (live === "sarvam") return sarvamVoices(process.env).map(({ id, name, languages }) => ({ id, name, languages }));
  return getVoiceProvider().listVoices();
};
/** voice id -> language -> who actually speaks it. Two tables, because the automatic voice is male when Telugu is ticked. */
export interface VoicePlans { withTelugu: Record<string, Record<string, string>>; without: Record<string, Record<string, string>> }
export function voicePlans(voices: VoiceInfo[], languages: readonly string[], engine: VoiceEngine = "plivo"): VoicePlans | null {
  if ((process.env.VOICE_PROVIDER || "mock").trim().toLowerCase() !== "pipeline") return null;
  const table = (picked: string[]) => Object.fromEntries(["", ...voices.map(v => v.id)].map(id => {
    const chosen = id && id !== "sarvam-default" ? id : undefined;
    const speaks = engine === "sarvam" ? sarvamEngineVoice(chosen, picked) : plivoEngineVoice(chosen, picked);
    return [id, Object.fromEntries(languages.map(l => { const v = voiceLabel(voiceForLanguage(speaks, l, picked)); return [l, v.name]; }))];
  }));
  return { withTelugu: table(["te"]), without: table([]) };
}
export async function providerLanguages(): Promise<string[]> { return [...new Set((await listVoices()).flatMap(v => v.languages))]; }

async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try { await c.query("begin"); const r = await fn(c); await c.query("commit"); return r; }
  catch (e) { await c.query("rollback").catch(() => {}); throw e; }
  finally { c.release(); }
}
const q = async <T = Record<string, any>>(c: PoolClient | typeof pool, text: string, params: unknown[] = []) => (await c.query(text, params)).rows as T[];

async function businessName(c: PoolClient | typeof pool, tenantId: string): Promise<string> {
  const r = (await q<{ name: string }>(c, "select name from tenants where id=$1", [tenantId]))[0];
  if (!r) throw new AppError("We could not find your business account.", "not_found");
  return r.name;
}
async function callingProductId(c: PoolClient | typeof pool): Promise<string> {
  const r = (await q<{ id: string }>(c, "select id from products where slug='calling'"))[0];
  if (!r) throw new AppError("The Calling Agents product is not set up yet.", "not_found");
  return r.id;
}
async function audit(c: PoolClient, ctx: Ctx, action: string, agentId: string, meta: Record<string, unknown> = {}) {
  await c.query("insert into audit_logs(tenant_id,actor_id,action,target_type,target_id,meta) values ($1,$2,$3,'agent',$4,$5)", [ctx.tenantId, ctx.userId, action, agentId, JSON.stringify(meta)]);
}

async function knowledgeBudget(c: PoolClient | typeof pool, tenantId: string, agentId: string): Promise<KnowledgeBudget> {
  const docs = await q<{ title: string; content: string; source: string | null }>(c,
    "select title, content, source from knowledge_docs where tenant_id=$1 and (agent_id=$2 or agent_id is null) order by created_at, id", [tenantId, agentId]);
  return assembleKnowledge(docs);
}
type AgentLock = { id: string; status: string; current_version: number };
/** True when the saved version must stay as it is: it is switched on, or the business has been asked about it. A change then makes a new version. */
async function keepsVersion(c: PoolClient, a: AgentLock): Promise<boolean> {
  if (a.status === "active" || a.status === "paused") return true;
  return !!(await c.query("select 1 from reviews where agent_id=$1 and version=$2 and status in ('waiting','approved','live') limit 1", [a.id, a.current_version])).rowCount;
}
/** The business keeps testing what is saved now; an "okay" given to the older wording no longer counts. */
const followReviews = (c: PoolClient, tenantId: string, agentId: string, version: number) =>
  c.query("update reviews set version=$3, status='waiting', decided_by=null, decided_at=null, by_team=false where tenant_id=$1 and agent_id=$2 and status in ('waiting','approved','changes')", [tenantId, agentId, version]);

/**
 * Re-pin the knowledge snapshot after a document change. Draft agents are updated in place; active/paused agents get a NEW version
 * (copy of the current config + new knowledge) so campaigns pinned to the earlier version keep their knowledge unchanged.
 * Caller must hold the agents row lock. Returns the version that now carries the knowledge.
 */
async function repinKnowledge(c: PoolClient, ctx: Ctx, a: AgentLock): Promise<number> {
  const cur = (await q<{ config: AgentConfig }>(c, "select config from agent_versions where agent_id=$1 and tenant_id=$2 and version=$3", [a.id, ctx.tenantId, a.current_version]))[0];
  const knowledge = (await knowledgeBudget(c, ctx.tenantId, a.id)).parts;
  const config = { ...(cur?.config ?? {}), knowledge };
  if (await keepsVersion(c, a)) {
    const version = a.current_version + 1;
    await followReviews(c, ctx.tenantId, a.id, version);
    await c.query("insert into agent_versions(tenant_id,agent_id,version,config,created_by) values ($1,$2,$3,$4,$5)", [ctx.tenantId, a.id, version, JSON.stringify(config), ctx.userId]);
    await c.query("update agents set current_version=$3 where id=$1 and tenant_id=$2", [a.id, ctx.tenantId, version]);
    return version;
  }
  await c.query("update agent_versions set config=$4 where agent_id=$1 and tenant_id=$2 and version=$3", [a.id, ctx.tenantId, a.current_version, JSON.stringify(config)]);
  return a.current_version;
}

// ---------- reads ----------
export async function getEntitlement(tenantId: string): Promise<(Entitlement & { found: boolean })> {
  const r = (await q<{ max_active_agents: number; max_users: number; max_concurrent: number; expires_at: Date | null }>(pool,
    "select e.max_active_agents,e.max_users,e.max_concurrent,e.expires_at from entitlements e join products p on p.id=e.product_id where e.tenant_id=$1 and p.slug='calling'", [tenantId]))[0];
  if (!r) return { found: false, maxActiveAgents: 0, maxUsers: 0, maxConcurrentCalls: 0, expiresAt: null };
  return { found: true, maxActiveAgents: r.max_active_agents, maxUsers: r.max_users, maxConcurrentCalls: r.max_concurrent, expiresAt: r.expires_at };
}

const mapAgent = (r: any): AgentRow => ({ id: r.id, name: r.name, description: r.description, status: r.status, currentVersion: r.current_version, templateId: r.template_id, createdAt: new Date(r.created_at).toISOString() });

/** Agents counting towards the business's slots: every one that has not been removed, drafts included, in every branch. */
export async function agentSlotsUsed(c: PoolClient | typeof pool, tenantId: string): Promise<number> {
  return Number((await q<{ n: number }>(c, "select count(*)::int n from agents a join products p on p.id=a.product_id and p.slug='calling' where a.tenant_id=$1 and a.status<>'archived'", [tenantId]))[0]?.n ?? 0);
}
const slotsFullMessage = `All ${AGENT_SLOTS} agent slots are in use. Remove an agent to create another.`;

export async function listAgents(tenantId: string, branchIds?: BranchIds): Promise<{ agents: AgentRow[]; activeCount: number; maxActive: number; hasEntitlement: boolean; expired: boolean; slotsUsed: number }> {
  const params: unknown[] = [tenantId];
  const bc = branchCond(branchIds, "a.branch_id", params);
  const rows = await q(pool, `select a.* from agents a join products p on p.id=a.product_id where a.tenant_id=$1 and p.slug='calling' and a.status<>'archived' and ${bc} order by a.created_at desc`, params);
  const agents = rows.map(mapAgent), e = await getEntitlement(tenantId);
  return { agents, activeCount: agents.filter(a => a.status === "active").length, maxActive: e.maxActiveAgents, hasEntitlement: e.found, expired: !!e.expiresAt && e.expiresAt <= new Date(), slotsUsed: await agentSlotsUsed(pool, tenantId) };
}

/**
 * What the editor page was opened on: the version, its saved script and the typed knowledge. Saving from a page whose stamp no
 * longer matches would write the page's old copy over newer changes, so it is refused (see saveAgent).
 */
export function editStamp(version: number, config: unknown, knowledge: string, fields: unknown): string {
  return createHash("sha1").update(JSON.stringify([version, config ?? null, knowledge, fields ?? null])).digest("hex").slice(0, 20);
}
async function currentStamp(c: PoolClient | typeof pool, tenantId: string, agentId: string): Promise<string> {
  const a = (await c.query("select current_version from agents where id=$1 and tenant_id=$2", [agentId, tenantId])).rows[0];
  const v = (await c.query("select config from agent_versions where agent_id=$1 and tenant_id=$2 and version=$3", [agentId, tenantId, a?.current_version])).rows[0];
  const k = (await c.query("select content from knowledge_docs where agent_id=$1 and tenant_id=$2 and source='typed' order by created_at limit 1", [agentId, tenantId])).rows[0];
  const f = (await c.query("select key,label,type,options,required from collect_fields where agent_id=$1 and tenant_id=$2 order by sort_order", [agentId, tenantId])).rows;
  return editStamp(a?.current_version ?? 0, v?.config, k?.content ?? "", f);
}

export async function getAgent(tenantId: string, agentId: string, branchIds?: BranchIds): Promise<AgentDetail | null> {
  if (!/^[0-9a-f-]{36}$/i.test(agentId)) return null;
  const a = (await q(pool, "select * from agents where id=$1 and tenant_id=$2", [agentId, tenantId]))[0];
  if (!a || !branchAllowed(branchIds, a.branch_id)) return null;
  const v = (await q<{ config: AgentConfig }>(pool, "select config from agent_versions where agent_id=$1 and tenant_id=$2 and version=$3", [agentId, tenantId, a.current_version]))[0];
  const fields = await q<any>(pool, "select key,label,type,options,required from collect_fields where agent_id=$1 and tenant_id=$2 order by sort_order", [agentId, tenantId]);
  const docs = await q<any>(pool, "select id,title,source,content from knowledge_docs where agent_id=$1 and tenant_id=$2 order by created_at", [agentId, tenantId]);
  const versions = await q<any>(pool, "select version,created_at from agent_versions where agent_id=$1 and tenant_id=$2 order by version desc", [agentId, tenantId]);
  const typed = docs.find(d => d.source === "typed");
  const cfg = v?.config ?? ({} as Partial<AgentConfig>);
  return {
    ...mapAgent(a),
    config: { job: cfg.job ?? "", voiceId: cfg.voiceId, languages: cfg.languages ?? ["en"], openingLine: cfg.openingLine ?? "", instructions: cfg.instructions ?? "", overview: cfg.overview ?? "", style: cfg.style ?? "", rules: cfg.rules ?? "", voiceTuning: cfg.voiceTuning ?? {}, languageVoices: cfg.languageVoices ?? {}, outcomes: cfg.outcomes ?? [], details: cfg.details, resultRules: cfg.resultRules ?? {}, resultLogic: cfg.resultLogic, dashboard: cfg.dashboard,
      transferNumber: cfg.transferNumber, voicemail: cfg.voicemail ?? "hangup", maxDurationSec: cfg.maxDurationSec ?? 300, fields: [] },
    fields: fields.map(f => ({ key: f.key, label: f.label, type: f.type, options: f.options ?? undefined, required: f.required })),
    knowledgeText: typed?.content ?? "",
    knowledgeDocs: docs.filter(d => d.source !== "typed").map(d => ({ id: d.id, title: d.title, source: d.source, chars: (d.content as string).length })),
    versions: versions.map(x => ({ version: x.version, createdAt: new Date(x.created_at).toISOString() })),
    knowledgeBudget: await knowledgeBudget(pool, tenantId, agentId),
    stamp: await currentStamp(pool, tenantId, agentId),
  };
}

export interface TemplateRow { id: string; name: string; description: string | null; categoryName: string | null; inYourCategory: boolean }
/** Templates for the tenant's own category first, then every other category (any category may be used). */
export async function listTemplates(tenantId: string): Promise<{ mine: TemplateRow[]; others: TemplateRow[] }> {
  const t = (await q<{ category_id: string | null }>(pool, "select category_id from tenants where id=$1", [tenantId]))[0];
  const rows = await q<any>(pool, `select t.id,t.name,t.description,c.name as category_name,c.sort_order as cs,t.sort_order from templates t join products p on p.id=t.product_id and p.slug='calling'
    left join business_categories c on c.id=t.category_id where not t.hidden and (c.id is null or not c.hidden) order by c.sort_order nulls last, t.sort_order, t.name`);
  const mapped = rows.map(r => ({ id: r.id, name: r.name, description: r.description, categoryName: r.category_name, inYourCategory: false }));
  const mineIds = new Set((await q<any>(pool, "select id from templates where category_id is not distinct from $1 and $1 is not null", [t?.category_id ?? null])).map(r => r.id));
  const all = mapped.map(m => ({ ...m, inYourCategory: mineIds.has(m.id) }));
  return { mine: all.filter(x => x.inYourCategory), others: all.filter(x => !x.inYourCategory) };
}

// ---------- writes ----------
const DEFAULT_OUTCOMES = ["Interested", "Not interested", "Call back later", "Wrong number"];

/** Create a draft agent from a template (any category) or blank. */
export async function createAgent(ctx: Ctx, opts: { templateId?: string; name?: string; branchId?: string | null }): Promise<string> {
  assertCanWrite(ctx.role);
  const pick = chooseBranch(ctx.branchIds, opts.branchId);
  if ("error" in pick) throw new AppError(pick.error, "forbidden");
  return tx(async c => {
    if (pick.branchId && !(/^[0-9a-f-]{36}$/i.test(pick.branchId) && (await q(c, "select 1 from branches where id=$1 and tenant_id=$2", [pick.branchId, ctx.tenantId]))[0])) throw new AppError("That branch was not found.", "not_found");
    await c.query("select 1 from tenants where id=$1 for update", [ctx.tenantId]); // two people creating at once must not both take the last slot
    if (await agentSlotsUsed(c, ctx.tenantId) >= AGENT_SLOTS) throw new AppError(slotsFullMessage, "limit");
    const biz = await businessName(c, ctx.tenantId), productId = await callingProductId(c);
    let name = opts.name?.trim() || "Untitled agent", description = "", knowledgeText = "";
    let config: AgentConfig = { job: "", languages: ["en"], openingLine: ensureDisclosure("How can we help you today?", biz), instructions: "", outcomes: DEFAULT_OUTCOMES, voicemail: "hangup", maxDurationSec: 300, fields: [] };
    let templateId: string | null = null;
    if (opts.templateId) {
      const t = (await q<any>(c, "select t.* from templates t join products p on p.id=t.product_id and p.slug='calling' where t.id=$1 and not t.hidden", [opts.templateId]))[0];
      if (!t) throw new AppError("That template is no longer available.", "not_found");
      const s = t.spec as Record<string, any>;
      templateId = t.id; name = opts.name?.trim() || t.name; description = t.description ?? "";
      config = {
        job: t.name, languages: (s.languages ?? ["en"]).filter((l: string) => ["en", "hi", "te", "kn", "ta"].includes(l)).length ? (s.languages as string[]).filter(l => ["en", "hi", "te", "kn", "ta"].includes(l)) as AgentConfig["languages"] : ["en"],
        openingLine: ensureDisclosure(fillBusinessName(String(s.opening_line ?? s.openingLine ?? ""), biz), biz),
        instructions: fillBusinessName(String(s.instructions ?? ""), biz), outcomes: s.outcomes ?? DEFAULT_OUTCOMES,
        voicemail: s.voicemail ?? "hangup", maxDurationSec: s.max_duration_sec ?? s.maxDurationSec ?? 300, fields: (s.fields ?? []) as FieldInput[],
      };
      knowledgeText = "";
    }
    const a = (await q<{ id: string }>(c, "insert into agents(tenant_id,product_id,name,description,status,current_version,template_id,created_by,branch_id) values ($1,$2,$3,$4,'draft',1,$5,$6,$7) returning id",
      [ctx.tenantId, productId, name, description, templateId, ctx.userId, pick.branchId]))[0]!;
    await c.query("insert into agent_versions(tenant_id,agent_id,version,config,created_by) values ($1,$2,1,$3,$4)", [ctx.tenantId, a.id, JSON.stringify(config), ctx.userId]);
    await replaceFields(c, ctx.tenantId, a.id, config.fields);
    if (knowledgeText) await c.query("insert into knowledge_docs(tenant_id,agent_id,title,content,source) values ($1,$2,'Knowledge base',$3,'typed')", [ctx.tenantId, a.id, knowledgeText]);
    await audit(c, ctx, "agent.create", a.id, { templateId });
    return a.id;
  });
}

async function replaceFields(c: PoolClient, tenantId: string, agentId: string, fields: FieldInput[]) {
  await c.query("delete from collect_fields where agent_id=$1 and tenant_id=$2", [agentId, tenantId]);
  let i = 0;
  for (const f of fields) await c.query("insert into collect_fields(tenant_id,agent_id,key,label,type,options,required,sort_order) values ($1,$2,$3,$4,$5,$6,$7,$8)",
    [tenantId, agentId, f.key, f.label, f.type, f.type === "choice" ? JSON.stringify(f.options ?? []) : null, f.required ?? false, i++]);
}

/**
 * Save the builder form. Draft agents are edited in place. Active or paused agents get a NEW agent_versions row and
 * agents.current_version is bumped, so campaigns pinned to an older version (campaigns.agent_version) keep running unchanged.
 */
export async function saveAgent(ctx: Ctx, agentId: string, raw: AgentInput): Promise<{ version: number; newVersion: boolean; openingLine: string; stamp: string }> {
  assertCanWrite(ctx.role);
  const langs = await providerLanguages();
  return tx(async c => {
    const a = (await q<any>(c, "select * from agents where id=$1 and tenant_id=$2 for update", [agentId, ctx.tenantId]))[0];
    if (!a || !branchAllowed(ctx.branchIds, a.branch_id)) throw new AppError("We could not find that agent.", "not_found");
    if (a.status === "archived") throw new AppError("This agent is archived and cannot be edited.");
    if (raw.baseStamp && raw.baseStamp !== await currentStamp(c, ctx.tenantId, agentId)) throw new AppError("This agent was changed after you opened this page. Your change was not saved, so nothing newer was undone. Reload the page, then make your change again.", "validation");
    const n = normalizeAgentInput(raw, { businessName: await businessName(c, ctx.tenantId), providerLanguages: langs });
    // The form does not send the dashboard plan, the result logic or the proof flags, so saving the form must not wipe them.
    const before = (await q<{ config: AgentConfig }>(c, "select config from agent_versions where agent_id=$1 and tenant_id=$2 and version=$3", [agentId, ctx.tenantId, a.current_version]))[0]?.config;
    // The assistant's saves do not send Standard 1 or 2, so the agent keeps the one chosen before.
    if (!n.config.voiceEngine && before?.voiceEngine) n.config.voiceEngine = before.voiceEngine;
    const engine = n.config.voiceEngine ?? await voiceEngineFor(c, ctx.tenantId);
    // Cartesia and Inworld have their own female Telugu voices, so that permission (about Plivo's missing one) does not apply to them.
    if (needsFemaleTelugu(n.config.voiceId, n.config.languages) && !/^(cartesia|inworld):/.test(n.config.voiceId ?? "") && engine !== "sarvam" && !(await femaleTeluguAllowed(c, ctx.tenantId))) throw new AppError("Female Telugu voices are not switched on for your account. Choose a male voice, or untick Telugu.");
    if (raw.dashboard === undefined && before?.dashboard) n.config.dashboard = before.dashboard;
    if (before?.resultLogic) n.config.resultLogic = before.resultLogic;
    const proofKeys = new Set((before?.fields ?? []).filter(f => f.proof).map(f => f.key));
    if (proofKeys.size) n.config.fields = n.config.fields.map(f => f.proof === undefined && proofKeys.has(f.key) ? { ...f, proof: true } : f);
    const bump = await keepsVersion(c, a);
    const version = bump ? a.current_version + 1 : a.current_version;
    await followReviews(c, ctx.tenantId, agentId, version);
    await c.query("delete from knowledge_docs where agent_id=$1 and tenant_id=$2 and source='typed'", [agentId, ctx.tenantId]);
    if (n.knowledgeText) await c.query("insert into knowledge_docs(tenant_id,agent_id,title,content,source) values ($1,$2,'Knowledge base',$3,'typed')", [ctx.tenantId, agentId, n.knowledgeText]);
    // Pin the knowledge into THIS version's config so running campaigns never read it live.
    n.config.knowledge = (await knowledgeBudget(c, ctx.tenantId, agentId)).parts;
    if (bump) await c.query("insert into agent_versions(tenant_id,agent_id,version,config,created_by) values ($1,$2,$3,$4,$5)", [ctx.tenantId, agentId, version, JSON.stringify(n.config), ctx.userId]);
    else await c.query("update agent_versions set config=$4 where agent_id=$1 and tenant_id=$2 and version=$3", [agentId, ctx.tenantId, version, JSON.stringify(n.config)]);
    await c.query("update agents set name=$3, description=$4, current_version=$5 where id=$1 and tenant_id=$2", [agentId, ctx.tenantId, n.name, n.description, version]);
    await replaceFields(c, ctx.tenantId, agentId, n.config.fields);
    await audit(c, ctx, bump ? "agent.new_version" : "agent.update", agentId, { version });
    return { version, newVersion: bump, openingLine: n.config.openingLine, stamp: await currentStamp(c, ctx.tenantId, agentId) };
  });
}

export async function addKnowledgeDoc(ctx: Ctx, agentId: string, title: string, content: string): Promise<{ version: number; newVersion: boolean }> {
  assertCanWrite(ctx.role);
  return tx(async c => {
    const a = (await q<any>(c, "select * from agents where id=$1 and tenant_id=$2 for update", [agentId, ctx.tenantId]))[0];
    if (!a || !branchAllowed(ctx.branchIds, a.branch_id)) throw new AppError("We could not find that agent.", "not_found");
    if (a.status === "archived") throw new AppError("This agent is archived and cannot be edited.");
    await c.query("insert into knowledge_docs(tenant_id,agent_id,title,content,source) values ($1,$2,$3,$4,$5)", [ctx.tenantId, agentId, title.slice(0, 200), content, "upload"]);
    const version = await repinKnowledge(c, ctx, a);
    await audit(c, ctx, "agent.knowledge_upload", agentId, { title, version });
    return { version, newVersion: version !== a.current_version };
  });
}
export async function removeKnowledgeDoc(ctx: Ctx, agentId: string, docId: string): Promise<void> {
  assertCanWrite(ctx.role);
  await tx(async c => {
    const a = (await q<any>(c, "select * from agents where id=$1 and tenant_id=$2 for update", [agentId, ctx.tenantId]))[0];
    if (!a || !branchAllowed(ctx.branchIds, a.branch_id)) throw new AppError("We could not find that agent.", "not_found");
    const r = await c.query("delete from knowledge_docs where id=$1 and agent_id=$2 and tenant_id=$3 and source<>'typed'", [docId, agentId, ctx.tenantId]);
    if (r.rowCount) { const version = await repinKnowledge(c, ctx, a); await audit(c, ctx, "agent.knowledge_remove", agentId, { docId, version }); }
  });
}

/**
 * Remove an agent and free its slot. The row is archived, not deleted, so past calls, results and invoices keep working.
 * Refused while it is calling; its other unfinished campaigns are stopped so they can never dial a removed agent.
 */
export async function removeAgent(ctx: Ctx, agentId: string): Promise<void> {
  assertCanWrite(ctx.role);
  if (!/^[0-9a-f-]{36}$/i.test(agentId)) throw new AppError("We could not find that agent.", "not_found");
  await tx(async c => {
    const a = (await q<any>(c, "select * from agents where id=$1 and tenant_id=$2 for update", [agentId, ctx.tenantId]))[0];
    if (!a || !branchAllowed(ctx.branchIds, a.branch_id)) throw new AppError("We could not find that agent.", "not_found");
    if (a.status === "archived") return;
    const busy = (await q<{ n: number }>(c, `select (select count(*) from campaigns where agent_id=$1 and tenant_id=$2 and status='running')::int
        + (select count(*) from conversations where agent_id=$1 and tenant_id=$2 and status in ('queued','in_progress') and channel <> 'whatsapp')::int as n`, [agentId, ctx.tenantId]))[0]!.n;
    if (busy > 0) throw new AppError("This agent is calling right now. Stop its campaigns and wait for its calls to finish, then remove it.");
    await c.query("update campaigns set status='stopped' where agent_id=$1 and tenant_id=$2 and status in ('draft','scheduled','paused')", [agentId, ctx.tenantId]);
    await c.query("update phone_numbers set agent_id=null where agent_id=$1 and tenant_id=$2", [agentId, ctx.tenantId]);
    await c.query("update agents set status='archived' where id=$1 and tenant_id=$2", [agentId, ctx.tenantId]);
    await audit(c, ctx, "agent.remove", agentId, { name: a.name });
  });
}

/** Readiness check shown before activation. */
export function activationProblems(cfg: Pick<AgentConfig, "instructions" | "voiceId" | "languages">): string[] {
  const p: string[] = [];
  if (!cfg.voiceId) p.push("Choose a voice");
  if (!cfg.instructions.trim()) p.push("Add instructions for the agent");
  if (!cfg.languages.length) p.push("Pick at least one language");
  return p;
}

/** Activate an agent if the pack allows it. Draft/paused agents do not count; only active ones do. Serialised per tenant via the entitlement row lock. */
/** Switch an agent on. goLiveVersion pins the approved version that real calls use from now on. */
export async function activateAgent(ctx: Ctx, agentId: string, goLiveVersion?: number): Promise<void> {
  assertCanWrite(ctx.role);
  await tx(async c => {
    const a = (await q<any>(c, "select * from agents where id=$1 and tenant_id=$2 for update", [agentId, ctx.tenantId]))[0];
    if (!a || !branchAllowed(ctx.branchIds, a.branch_id)) throw new AppError("We could not find that agent.", "not_found");
    if (a.status === "active" && goLiveVersion === undefined) return;
    if (a.status === "archived") throw new AppError("Archived agents cannot be activated.");
    const version: number = goLiveVersion ?? a.live_version ?? a.current_version;
    const v = (await q<{ config: AgentConfig }>(c, "select config from agent_versions where agent_id=$1 and version=$2", [agentId, version]))[0];
    if (!v) throw new AppError("That version was not found.", "not_found");
    const problems = activationProblems({ instructions: v?.config.instructions ?? "", voiceId: v?.config.voiceId, languages: v?.config.languages ?? [] });
    if (problems.length) throw new AppError(`Before activating: ${problems.join(", ").toLowerCase()}.`, "validation", problems);
    const ent = (await q<any>(c, "select e.* from entitlements e join products p on p.id=e.product_id and p.slug='calling' where e.tenant_id=$1 for update of e", [ctx.tenantId]))[0];
    if (!ent) throw new AppError("Your business has no active Calling Agents plan yet. Choose a plan to activate agents.", "limit");
    const active = Number((await q<any>(c, "select count(*)::int n from agents where tenant_id=$1 and status='active' and product_id=$2", [ctx.tenantId, a.product_id]))[0]!.n);
    const verdict = canActivateAgent({ maxActiveAgents: ent.max_active_agents, maxUsers: ent.max_users, maxConcurrentCalls: ent.max_concurrent, expiresAt: ent.expires_at }, active);
    if (!verdict.ok && a.status !== "active") throw new AppError(verdict.reason ?? "Your plan does not allow another active agent.", "limit");
    // Publish = pin knowledge into the version being activated (in place; it has no running campaigns yet) unless it was already pinned.
    if (!Array.isArray((v?.config as AgentConfig | undefined)?.knowledge)) {
      const knowledge = (await knowledgeBudget(c, ctx.tenantId, agentId)).parts;
      await c.query("update agent_versions set config = config || $4::jsonb where agent_id=$1 and tenant_id=$2 and version=$3", [agentId, ctx.tenantId, version, JSON.stringify({ knowledge })]);
    }
    await c.query("update agents set status='active', live_version=coalesce($3::int, live_version) where id=$1 and tenant_id=$2", [agentId, ctx.tenantId, goLiveVersion ?? null]);
    // Making a version live moves this agent's unfinished campaigns onto it too: each campaign used to stay on the version it was
    // started with, so a change made live never reached the calls. Test calls and finished campaigns keep theirs.
    if (goLiveVersion !== undefined) {
      const moved = await c.query(`update campaigns set agent_version=$3 where agent_id=$1 and tenant_id=$2 and not is_test
        and status not in ('completed','stopped') and agent_version is distinct from $3 returning id`, [agentId, ctx.tenantId, goLiveVersion]);
      if (moved.rowCount) await audit(c, ctx, "campaign.agent_version", agentId, { version: goLiveVersion, campaigns: moved.rows.map(r => r.id) });
    }
    await audit(c, ctx, "agent.activate", agentId);
  });
}

export async function pauseAgent(ctx: Ctx, agentId: string): Promise<void> {
  assertCanWrite(ctx.role);
  await tx(async c => {
    const own = (await q<any>(c, "select branch_id from agents where id=$1 and tenant_id=$2", [agentId, ctx.tenantId]))[0];
    if (!own || !branchAllowed(ctx.branchIds, own.branch_id)) throw new AppError("We could not find that agent.", "not_found");
    const r = await c.query("update agents set status='paused' where id=$1 and tenant_id=$2 and status='active'", [agentId, ctx.tenantId]);
    if (r.rowCount === 0) {
      const a = (await q(c, "select id from agents where id=$1 and tenant_id=$2", [agentId, ctx.tenantId]))[0];
      if (!a || !branchAllowed(ctx.branchIds, a.branch_id)) throw new AppError("We could not find that agent.", "not_found");
      return; // already not active
    }
    await audit(c, ctx, "agent.pause", agentId);
  });
}
