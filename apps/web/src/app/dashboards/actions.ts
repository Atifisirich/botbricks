"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  askYourData, createDefaultDashboard, insertDashboard, loadTenantContext, promptToWidgetConfig, runWidgetQuery,
  suggestStarterDashboard, weeklyInsights, type AskAnswer, type WeeklyInsights, type WidgetResult,
} from "@botbricks/dashboards";
import type { WidgetConfig } from "@botbricks/core";
import { pool } from "@/lib/db";
import { getSession, requireWrite, type Role } from "@/lib/session";
import * as store from "@/lib/dashboards/store";
import { TEAM_ONLY } from "@/lib/studio";
import { getLlm, guard, type ActionResult } from "@/lib/dashboards/service";

const UUID = z.string().uuid();
const writer = async () => { const s = await getSession(); requireWrite(s); return s; };
/** Dashboards and their charts are built by the platform team. Businesses view, filter, share and ask questions. */
const builder = async () => { const s = await writer(); if (!s.isTeam) throw new store.StoreError(TEAM_ONLY); return s; };
const touch = (id?: string) => { revalidatePath("/dashboards"); if (id) revalidatePath(`/dashboards/${id}`); };

// ---------- dashboards (write) ----------
export async function createDashboardAction(formData: FormData) {
  const s = await builder();
  const name = String(formData.get("name") ?? "").trim();
  const agentId = String(formData.get("agentId") ?? "") || null;
  const id = await store.createDashboard(pool, s.tenantId, s.userId, { name: name || "Untitled dashboard", agentId }, s.branchIds);
  touch(); redirect(`/dashboards/${id}`);
}

export async function createCategoryDefaultAction() {
  const s = await builder();
  const { dashboardId } = await createDefaultDashboard(pool, s.tenantId, { ownerId: s.userId, isHome: false });
  touch(); redirect(`/dashboards/${dashboardId}`);
}

export async function createAgentDashboardAction(formData: FormData) {
  const s = await builder();
  const agentId = UUID.parse(String(formData.get("agentId") ?? ""));
  const ai = formData.get("ai") === "1";
  const llm = ai ? getLlm() : null;
  let id: string;
  // A restricted member can only build a dashboard for an agent of their own branches.
  const visibleAgents = await loadTenantContext(pool, s.tenantId, s.branchIds);
  if (!visibleAgents.agents.some(a => a.id === agentId) && s.branchIds.length > 0) throw new Error("Agent not found");
  if (llm) {
    const ctx = visibleAgents;
    const agent = ctx.agents.find(a => a.id === agentId);
    if (!agent) throw new Error("Agent not found");
    const { widgets } = await suggestStarterDashboard(llm, agent, ctx);
    id = await insertDashboard(pool, s.tenantId, { name: `${agent.name} dashboard`, agentId, isHome: false, ownerId: s.userId }, widgets);
  } else id = (await createDefaultDashboard(pool, s.tenantId, { ownerId: s.userId, agentId })).dashboardId;
  touch(); redirect(`/dashboards/${id}`);
}

export async function duplicateDashboardAction(formData: FormData) {
  const s = await builder();
  const src = UUID.parse(String(formData.get("id")));
  await store.assertVisible(pool, s.tenantId, src, s.branchIds);
  const id = await store.duplicateDashboard(pool, s.tenantId, s.userId, src);
  touch(); redirect(`/dashboards/${id}`);
}
export async function deleteDashboardAction(formData: FormData) {
  const s = await builder();
  const id = UUID.parse(String(formData.get("id")));
  await store.assertVisible(pool, s.tenantId, id, s.branchIds);
  await store.deleteDashboard(pool, s.tenantId, id);
  touch(); redirect("/dashboards");
}

export async function renameDashboardAction(id: string, name: string) {
  return guard(async () => { const s = await builder(); await store.assertVisible(pool, s.tenantId, id, s.branchIds); await store.renameDashboard(pool, s.tenantId, id, name); touch(id); return {}; });
}
export async function setSharedAction(id: string, on: boolean) {
  return guard(async () => { const s = await writer(); await store.assertVisible(pool, s.tenantId, id, s.branchIds); const token = await store.setShared(pool, s.tenantId, id, on); touch(id); return { token }; });
}
export async function setHomeAction(id: string) {
  return guard(async () => { const s = await writer(); await store.assertVisible(pool, s.tenantId, id, s.branchIds); await store.setHome(pool, s.tenantId, id); touch(id); return {}; });
}
export async function setRoleDefaultAction(id: string, role: Role) {
  return guard(async () => { const s = await builder(); await store.assertVisible(pool, s.tenantId, id, s.branchIds); await store.setRoleDefault(pool, s.tenantId, id, role); touch(id); return {}; });
}
export async function saveViewAction(id: string, name: string, branchId: string | null) {
  return guard(async () => { const s = await writer(); await store.assertVisible(pool, s.tenantId, id, s.branchIds); await store.saveView(pool, s.tenantId, id, name, branchId ? { branchId } : {}, s.branchIds); touch(id); return {}; });
}
export async function deleteViewAction(id: string, viewId: string) {
  return guard(async () => { const s = await writer(); await store.assertVisible(pool, s.tenantId, id, s.branchIds); await store.deleteView(pool, s.tenantId, viewId); touch(id); return {}; });
}

// ---------- widgets (write) ----------
export async function addWidgetAction(dashboardId: string, config: unknown) {
  return guard(async () => { const s = await builder(); await store.assertVisible(pool, s.tenantId, dashboardId, s.branchIds); const id = await store.addWidget(pool, s.tenantId, dashboardId, config); touch(dashboardId); return { id }; });
}
export async function updateWidgetAction(dashboardId: string, widgetId: string, config: unknown) {
  return guard(async () => { const s = await builder(); await store.assertVisible(pool, s.tenantId, dashboardId, s.branchIds); await store.updateWidget(pool, s.tenantId, dashboardId, widgetId, config); touch(dashboardId); return {}; });
}
export async function removeWidgetAction(dashboardId: string, widgetId: string) {
  return guard(async () => { const s = await builder(); await store.assertVisible(pool, s.tenantId, dashboardId, s.branchIds); await store.removeWidget(pool, s.tenantId, dashboardId, widgetId); touch(dashboardId); return {}; });
}
export async function saveLayoutAction(dashboardId: string, items: unknown) {
  return guard(async () => { const s = await builder(); await store.assertVisible(pool, s.tenantId, dashboardId, s.branchIds); await store.saveLayout(pool, s.tenantId, dashboardId, items); touch(dashboardId); return {}; });
}

/** Preview a hand-built config (no save). */
export async function previewWidgetAction(config: unknown, scope: { agentId?: string; branchId?: string }): Promise<ActionResult<{ result: WidgetResult }>> {
  return guard(async () => {
    const s = await builder();
    const branchId = await store.validBranch(pool, s.tenantId, scope.branchId, s.branchIds);
    const agentId = scope.agentId && UUID.safeParse(scope.agentId).success ? scope.agentId : undefined;
    return { result: await runWidgetQuery(pool, s.tenantId, config, { scope: { agentId, branchId }, branchIds: s.branchIds }) };
  });
}

/** AI builder: prompt -> validated config -> preview. Nothing is saved until the user clicks Add (addWidgetAction). */
export async function aiWidgetAction(prompt: string): Promise<ActionResult<{ config: WidgetConfig; result: WidgetResult }>> {
  return guard(async () => {
    const s = await builder();
    const llm = getLlm();
    if (!llm) throw new store.StoreError("AI is not configured (set LLM_BASE_URL, LLM_API_KEY, LLM_MODEL).");
    const ctx = await loadTenantContext(pool, s.tenantId, s.branchIds);
    const config = await promptToWidgetConfig(llm, prompt, ctx);
    return { config, result: await runWidgetQuery(pool, s.tenantId, config, { branchIds: s.branchIds }) };
  });
}

// ---------- read-only AI (all roles) ----------
export async function insightsAction(): Promise<ActionResult<{ insights: WeeklyInsights }>> {
  return guard(async () => { const s = await getSession(); return { insights: await weeklyInsights(pool, getLlm(), s.tenantId, new Date(), s.branchIds) }; });
}
export async function askAction(question: string): Promise<ActionResult<{ answer: AskAnswer }>> {
  return guard(async () => {
    const s = await getSession();
    const llm = getLlm();
    if (!llm) throw new store.StoreError("AI is not configured (set LLM_BASE_URL, LLM_API_KEY, LLM_MODEL).");
    return { answer: await askYourData(pool, llm, s.tenantId, question, await loadTenantContext(pool, s.tenantId, s.branchIds), { branchIds: s.branchIds }) };
  });
}
