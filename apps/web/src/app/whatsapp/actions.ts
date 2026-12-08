"use server";
import { revalidatePath } from "next/cache";
import { guarded, requireCtx } from "@/lib/campaigns/action";
import { userMessage } from "@/lib/campaigns/common";
import * as wa from "@/lib/whatsapp";

const s = (f: FormData, k: string) => String(f.get(k) ?? "");
/** Only same-app relative paths are accepted as "back" targets. */
const back = (f: FormData, dflt: string) => { const b = s(f, "back"); return b.startsWith("/") && !b.startsWith("//") ? b : dflt; };

/* ---------- Settings -> Integrations ---------- */
export async function saveConnectionAction(f: FormData) {
  return guarded("/settings/integrations", async () => {
    const { ctx, db } = await requireCtx();
    await wa.saveConnection(db, ctx, { provider: s(f, "provider"), phoneNumberId: s(f, "phoneNumberId"), wabaId: s(f, "wabaId"), displayNumber: s(f, "displayNumber"), agentId: s(f, "agentId"), accessToken: s(f, "accessToken") });
    revalidatePath("/settings/integrations");
    return { ok: "WhatsApp number saved." };
  });
}
/** Called by the Connect WhatsApp button; returns a result instead of redirecting so the button can show it in place. */
export async function signupAction(i: wa.SignupInput): Promise<{ ok?: string; error?: string }> {
  const { ctx, db } = await requireCtx(); // outside the try: a signed-out session redirects by throwing
  try {
    const r = await wa.connectBySignup(db, ctx, i);
    revalidatePath("/settings/integrations");
    return { ok: `${r.displayNumber} is connected.${r.templates === null ? " Open Templates and press Sync to load your templates." : ""}` };
  } catch (e) {
    if (!(e instanceof Error && e.name === "UserError")) console.error("whatsapp signup failed", e);
    return { error: userMessage(e) };
  }
}
export async function removeTokenAction() {
  return guarded("/settings/integrations", async () => { const { ctx, db } = await requireCtx(); await wa.removeSavedToken(db, ctx); return { ok: "Saved token removed. The platform token is used now." }; });
}
export async function disconnectAction() {
  return guarded("/settings/integrations", async () => { const { ctx, db } = await requireCtx(); await wa.disconnect(db, ctx); return { ok: "WhatsApp number disconnected. Conversation history is kept." }; });
}
export async function testMessageAction(f: FormData) {
  return guarded("/settings/integrations", async () => {
    const { ctx, db } = await requireCtx();
    const id = await wa.sendTestMessage(db, ctx, s(f, "to"), s(f, "template"));
    return { to: `/whatsapp?c=${id}`, ok: "Test message sent." };
  });
}

/* ---------- templates ---------- */
export async function syncTemplatesAction() {
  return guarded("/whatsapp/templates", async () => { const { ctx, db } = await requireCtx(); const n = await wa.syncTemplates(db, ctx); return { ok: `${n} template${n === 1 ? "" : "s"} synced from WhatsApp.` }; });
}
export async function addTemplateAction(f: FormData) {
  return guarded("/whatsapp/templates", async () => {
    const { ctx, db } = await requireCtx();
    await wa.addTemplate(db, ctx, { name: s(f, "name"), language: s(f, "language"), category: s(f, "category"), status: s(f, "status"), body: s(f, "body") });
    return { ok: "Template saved." };
  });
}
export async function deleteTemplateAction(f: FormData) {
  return guarded("/whatsapp/templates", async () => { const { ctx, db } = await requireCtx(); await wa.deleteTemplate(db, ctx, s(f, "id")); return { ok: "Template removed." }; });
}

/* ---------- inbox ---------- */
export async function takeOverAction(f: FormData) {
  const id = s(f, "id");
  return guarded(`/whatsapp?c=${encodeURIComponent(id)}`, async () => { const { ctx, db } = await requireCtx(); await wa.takeOver(db, ctx, id); return { ok: "You have taken over. The agent will not reply until you hand back." }; });
}
export async function handBackAction(f: FormData) {
  const id = s(f, "id");
  return guarded(`/whatsapp?c=${encodeURIComponent(id)}`, async () => { const { ctx, db } = await requireCtx(); await wa.handBack(db, ctx, id); return { ok: "Handed back to the agent." }; });
}
export async function closeConversationAction(f: FormData) {
  const id = s(f, "id");
  return guarded(`/whatsapp?c=${encodeURIComponent(id)}`, async () => { const { ctx, db } = await requireCtx(); await wa.closeNow(db, ctx, id); return { ok: "Chat closed. Answers and charges are final." }; });
}
export async function staffReplyAction(f: FormData) {
  const id = s(f, "id");
  return guarded(`/whatsapp?c=${encodeURIComponent(id)}`, async () => { const { ctx, db } = await requireCtx(); await wa.staffReply(db, ctx, id, s(f, "text")); return { ok: "Message sent." }; });
}
export async function simulateInboundAction(f: FormData) {
  return guarded(back(f, "/whatsapp"), async () => { const { ctx, db } = await requireCtx(); await wa.simulateInbound(db, ctx, s(f, "from"), s(f, "text")); return { ok: "Simulated message received." }; });
}

/* ---------- agents ---------- */
export async function setAgentWhatsAppAction(f: FormData) {
  const agentId = s(f, "agentId");
  return guarded(back(f, `/agents/${agentId}`), async () => {
    const { ctx, db } = await requireCtx();
    const on = s(f, "enabled") === "true";
    await wa.setAgentEnabled(db, ctx, agentId, on);
    // The agent page shows `?msg=` (not `?ok=`).
    return { to: `/agents/${encodeURIComponent(agentId)}?msg=${encodeURIComponent(on ? "Agent switched on for WhatsApp." : "Agent switched off for WhatsApp.")}` };
  });
}

/* ---------- campaigns ---------- */
export async function createCampaignAction(f: FormData) {
  return guarded("/whatsapp/campaigns/new", async () => {
    const { ctx, db } = await requireCtx();
    const vars = f.getAll("var").map(String).map((v, i) => v === "text" ? `text:${s(f, `text${i}`)}` : v);
    const r = await wa.createWhatsAppCampaign(db, ctx, { name: s(f, "name"), agentId: s(f, "agentId"), listId: s(f, "listId"), templateId: s(f, "templateId"), variables: vars,
      startsOn: s(f, "startsOn") || null, windowStart: Number(s(f, "windowStart") || 9), windowEnd: Number(s(f, "windowEnd") || 21) });
    return { to: "/whatsapp/campaigns", ok: `Draft saved: ${r.contacts} contact${r.contacts === 1 ? "" : "s"}${r.skippedDnc ? `, ${r.skippedDnc} skipped (do not contact)` : ""}. Start it when ready.` };
  });
}
export async function campaignStatusAction(f: FormData) {
  return guarded("/whatsapp/campaigns", async () => {
    const { ctx, db } = await requireCtx();
    const action = s(f, "action") as "start" | "pause" | "resume" | "stop";
    const to = await wa.setWhatsAppCampaignStatus(db, ctx, s(f, "id"), action);
    return { ok: to === "running" ? "Campaign running. Messages go out between 9 am and 9 pm IST." : `Campaign ${to}.` };
  });
}
