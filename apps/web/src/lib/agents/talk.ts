/**
 * "Talk to the agent" in the builder: the saved agent, the same voice engine as a phone call, over the computer's
 * microphone and speakers. No phone line, nothing saved and nothing charged to the business; it costs us the voice, the
 * listening and the AI, so there is a daily cap per business.
 */
import { randomUUID } from "node:crypto";
import { callToken, plivoPipelineConfig, signedHeaders, type CallContext } from "@botbricks/channels";
import { loadAgentSnapshot, TEST_MAX_SECONDS } from "@botbricks/jobs";
import { familyVars } from "@botbricks/core";
import { pool } from "../db";
import { AppError, assertCanWrite } from "./schema";
import type { Ctx } from "./store";

const DAILY_LIMIT = 60;

export async function startBrowserTalk(ctx: Ctx, input: { agentId: string; vars: Record<string, string> }, env: Record<string, string | undefined> = process.env, fetchImpl: typeof fetch = fetch): Promise<{ url: string; seconds: number }> {
  assertCanWrite(ctx.role);
  const cfg = plivoPipelineConfig(env);
  if ((env.VOICE_PROVIDER || "").trim().toLowerCase() !== "pipeline" || !cfg) throw new AppError("Talking to the agent is not available here.");
  const agent = (await pool.query<{ current_version: number; status: string }>("select current_version, status from agents where id=$1 and tenant_id=$2", [input.agentId, ctx.tenantId])).rows[0];
  if (!agent || agent.status === "archived") throw new AppError("Agent not found.");
  const used = (await pool.query<{ n: number }>("select count(*)::int n from audit_logs where tenant_id=$1 and action='agent.browser_talk' and created_at > now() - interval '1 day'", [ctx.tenantId])).rows[0]!.n;
  if (used >= DAILY_LIMIT) throw new AppError("You have talked to agents many times today. Try again tomorrow, or use Call my phone.", "limit");
  await pool.query("insert into audit_logs(tenant_id,actor_id,action,target_type,target_id) values ($1,$2,'agent.browser_talk','agent',$3)", [ctx.tenantId, ctx.userId, input.agentId]);

  const loaded = await loadAgentSnapshot(pool, input.agentId, agent.current_version);
  const snapshot = { ...loaded, maxDurationSec: Math.min(loaded.maxDurationSec, TEST_MAX_SECONDS) };
  const businessName = (await pool.query<{ name: string }>("select name from tenants where id=$1", [ctx.tenantId])).rows[0]?.name ?? "the business";
  const vars: Record<string, string> = Object.fromEntries(Object.entries(input.vars).map(([k, v]): [string, string] => [k.slice(0, 60), String(v).slice(0, 200)]).filter(([k]) => /^\w+$/.test(k)));
  const conversationId = `talk-${randomUUID()}`;
  const talk: CallContext = { tenantId: ctx.tenantId, conversationId, to: "browser", agent: snapshot, vars: { ...vars, ...familyVars(vars), business_name: vars.business_name || businessName }, businessName, recording: false, browser: true };
  const body = JSON.stringify(talk);
  const base = cfg.voiceServerUrl.replace(/\/$/, "");
  const r = await fetchImpl(`${base}/internal/calls`, { method: "POST", headers: signedHeaders(cfg.webhookSecret, body), body }).catch(() => null);
  if (!r?.ok) throw new AppError("The voice server did not answer. Please try again in a minute.");
  return { url: `${base.replace(/^http/, "ws")}/browser?c=${encodeURIComponent(conversationId)}&t=${callToken(cfg.webhookSecret, conversationId)}`, seconds: snapshot.maxDurationSec };
}
