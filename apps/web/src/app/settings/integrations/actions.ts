"use server";
import { revalidatePath } from "next/cache";
import { requireCtx } from "@/lib/campaigns/action";
import { UserError, userMessage } from "@/lib/campaigns/common";
import { createApiKey, createWebhook, deleteWebhook, revokeApiKey, rotateWebhookSecret, updateWebhook } from "@/lib/integrations";

/** State returned to the forms. `secret` is shown once in the browser and never stored by us in plaintext (API keys) or listed again (webhook secrets). */
export interface FormState { error?: string; ok?: string; secret?: { label: string; value: string } }

async function run(fn: () => Promise<FormState>): Promise<FormState> {
  try { const r = await fn(); revalidatePath("/settings/integrations"); return r; }
  catch (e) { if (!(e instanceof UserError)) console.error("integrations action failed", e); return { error: userMessage(e) }; }
}
const str = (f: FormData, k: string) => String(f.get(k) ?? "");

export async function createApiKeyAction(_p: FormState, f: FormData): Promise<FormState> {
  return run(async () => { const { ctx, db } = await requireCtx(); const k = await createApiKey(db, ctx, str(f, "name"), f.getAll("branchIds").map(String)); return { ok: "API key created.", secret: { label: "API key", value: k.key } }; });
}
export async function revokeApiKeyAction(_p: FormState, f: FormData): Promise<FormState> {
  return run(async () => { const { ctx, db } = await requireCtx(); await revokeApiKey(db, ctx, str(f, "id")); return { ok: "Key revoked. It stops working immediately." }; });
}
export async function createWebhookAction(_p: FormState, f: FormData): Promise<FormState> {
  return run(async () => { const { ctx, db } = await requireCtx(); const w = await createWebhook(db, ctx, str(f, "url"), f.getAll("events").map(String)); return { ok: "Webhook added.", secret: { label: "Signing secret", value: w.secret } }; });
}
export async function toggleWebhookAction(_p: FormState, f: FormData): Promise<FormState> {
  return run(async () => { const { ctx, db } = await requireCtx(); const enabled = str(f, "enabled") === "true"; await updateWebhook(db, ctx, str(f, "id"), { enabled }); return { ok: enabled ? "Webhook enabled." : "Webhook paused." }; });
}
export async function rotateWebhookAction(_p: FormState, f: FormData): Promise<FormState> {
  return run(async () => { const { ctx, db } = await requireCtx(); const s = await rotateWebhookSecret(db, ctx, str(f, "id")); return { ok: "New signing secret created. The old one no longer works.", secret: { label: "Signing secret", value: s } }; });
}
export async function deleteWebhookAction(_p: FormState, f: FormData): Promise<FormState> {
  return run(async () => { const { ctx, db } = await requireCtx(); await deleteWebhook(db, ctx, str(f, "id")); return { ok: "Webhook deleted." }; });
}
