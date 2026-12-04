import { ZodError } from "zod";
import { LlmError, LlmOutputError, WidgetQueryError, createLlmClient, llmConfigFromEnv, runWidgetQuery, type LlmClient, type WidgetResult } from "@botbricks/dashboards";
import type { WidgetConfig } from "@botbricks/core";
import { StoreError, type Db, type WidgetRow } from "./store";

/** LLM client from LLM_BASE_URL / LLM_API_KEY / LLM_MODEL, or null when not configured (AI features degrade, nothing else breaks). */
export function getLlm(): LlmClient | null {
  try { return createLlmClient(llmConfigFromEnv()); } catch { return null; }
}

export type ActionResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

/** Turn expected failures into user-facing messages; anything else is logged and hidden. */
export async function guard<T extends object>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try { return { ok: true, ...(await fn()) }; } catch (e) {
    if (e instanceof WidgetQueryError || e instanceof StoreError || e instanceof LlmOutputError) return { ok: false, error: e.message };
    if (e instanceof LlmError) return { ok: false, error: "The AI service is unavailable right now. Please try again." };
    if (e instanceof ZodError) return { ok: false, error: e.issues.map(i => i.message).join("; ") };
    if (e instanceof Error && /Read-only role/.test(e.message)) return { ok: false, error: "Your role is read-only." };
    console.error("dashboard action failed", e);
    return { ok: false, error: "Something went wrong." };
  }
}

export type WidgetData = { result: WidgetResult } | { error: string };

/** Run every widget of a dashboard through the tenant-scoped layer; one bad widget never breaks the page. */
export async function loadWidgetData(db: Db, tenantId: string, widgets: WidgetRow[], scope: { agentId?: string; branchId?: string }, branchIds?: readonly string[]): Promise<Record<string, WidgetData>> {
  const now = new Date();
  const entries = await Promise.all(widgets.map(async (w): Promise<[string, WidgetData]> => {
    try { return [w.id, { result: await runWidgetQuery(db, tenantId, w.config, { now, scope, branchIds }) }]; }
    catch (e) { return [w.id, { error: e instanceof WidgetQueryError ? e.message : "Could not load this widget" }]; }
  }));
  return Object.fromEntries(entries);
}

export type { WidgetConfig };
