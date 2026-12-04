"use server";
import { revalidatePath } from "next/cache";
import { requireCtx, guarded } from "@/lib/campaigns/action";
import { UserError, userMessage } from "@/lib/campaigns/common";
import { createWorkflow, deleteWorkflow, publishWorkflow, runNow, saveDraft, setWorkflowEnabled, testRun } from "@/lib/workflows/service";
import type { DryRunResult } from "@botbricks/workflows";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");

/* ---------- form actions (list page): redirect with a flash message ---------- */

export async function createWorkflowAction(f: FormData) {
  await guarded("/workflows", async () => {
    const { ctx, db } = await requireCtx();
    const id = await createWorkflow(db, ctx, { name: str(f, "name") || undefined, templateKey: str(f, "template") || null });
    return { to: `/workflows/${id}`, ok: "Workflow created. Fill in the blanks, then publish it." };
  });
}
export async function toggleWorkflowAction(f: FormData) {
  const back = str(f, "back") === "detail" ? `/workflows/${str(f, "id")}` : "/workflows";
  await guarded(back, async () => {
    const { ctx, db } = await requireCtx();
    const on = str(f, "enabled") === "true";
    await setWorkflowEnabled(db, ctx, str(f, "id"), on);
    revalidatePath("/workflows");
    return { ok: on ? "Workflow switched on." : "Workflow switched off. Runs in progress stop at their next step." };
  });
}
export async function deleteWorkflowAction(f: FormData) {
  await guarded(`/workflows/${str(f, "id")}`, async () => {
    const { ctx, db } = await requireCtx();
    await deleteWorkflow(db, ctx, str(f, "id"));
    return { to: "/workflows", ok: "Workflow deleted." };
  });
}
export async function runNowAction(f: FormData) {
  const id = str(f, "id");
  await guarded(`/workflows/${id}/runs`, async () => {
    const { ctx, db } = await requireCtx();
    await runNow(db, ctx, id, str(f, "contactId") || null);
    return { ok: "Run started. It is picked up on the next tick (usually within a few minutes)." };
  });
}

/* ---------- builder actions (called from the client with JSON; return a result) ---------- */

export interface BuilderResult { ok?: string; error?: string; errors?: string[]; version?: number }
async function safe(fn: () => Promise<BuilderResult>): Promise<BuilderResult> {
  try { return await fn(); }
  catch (e) { if (!(e instanceof UserError)) console.error("workflow action failed", e); return { error: userMessage(e) }; }
}
export async function saveDraftAction(id: string, name: string, draft: unknown): Promise<BuilderResult> {
  return safe(async () => { const { ctx, db } = await requireCtx(); await saveDraft(db, ctx, id, name, draft); revalidatePath(`/workflows/${id}`); return { ok: "Draft saved. It is not live until you publish it." }; });
}
export async function publishAction(id: string, name: string, draft: unknown): Promise<BuilderResult> {
  return safe(async () => {
    const { ctx, db } = await requireCtx();
    const r = await publishWorkflow(db, ctx, id, name, draft);
    if (!r.ok) return { errors: r.errors };
    revalidatePath(`/workflows/${id}`); revalidatePath("/workflows");
    return { ok: `Published version ${r.version}. New runs use it; runs already in progress finish on the version they started with.`, version: r.version };
  });
}
export interface TestResult { error?: string; errors?: string[]; result?: DryRunResult; sample?: string }
export async function testRunAction(draft: unknown, conversationId: string | null): Promise<TestResult> {
  try { const { ctx, db } = await requireCtx(); return await testRun(db, ctx, draft, conversationId); }
  catch (e) { if (!(e instanceof UserError)) console.error("workflow test run failed", e); return { error: userMessage(e) }; }
}
