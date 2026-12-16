"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getSession } from "@/lib/session";
import { AppError, CALLED_PERSON_KEYS, type AgentInput } from "@/lib/agents/schema";
import { activateAgent, addKnowledgeDoc, createAgent, pauseAgent, removeAgent, removeKnowledgeDoc, saveAgent, type Ctx } from "@/lib/agents/store";
import { simulateCall, type SimulationResult } from "@/lib/agents/simulate";
import { extractDocumentText } from "@/lib/agents/extract";
import { voiceLibraryFor, voiceSample, type PreviewInput } from "@/lib/agents/preview";
import type { LibraryVoiceInfo } from "@botbricks/channels";
import { guarded, requireBuilder } from "@/lib/campaigns/action";
import { TEAM_ONLY } from "@/lib/studio";
import { query } from "@/lib/db";
import { createOnDemandCall } from "@/lib/campaigns/service";
import { dialNow } from "@/lib/campaigns/dial";
import { startBrowserTalk } from "@/lib/agents/talk";
import { applyProposal, chatTurn, type Attached, type ChatMessage, type Proposal } from "@/lib/agents/builder-chat";

/** Tenant scope comes ONLY from the session; ids from forms are just row ids and are always re-checked against the tenant. */
/** Building and changing agents is the platform team's job; a business asks for what it wants. */
async function ctx(): Promise<Ctx> {
  const s = await getSession();
  if (!s.isTeam) throw new AppError(TEAM_ONLY, "forbidden");
  return { tenantId: s.tenantId, userId: s.userId, role: s.role, branchIds: s.branchIds };
}
function plain(e: unknown): string {
  if (e instanceof AppError) return e.message;
  console.error(e);
  return "Something went wrong on our side. Please try again in a moment.";
}
const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const enc = encodeURIComponent;

export async function voiceSampleAction(input: PreviewInput): Promise<{ ok: true; audio: string } | { ok: false; message: string }> {
  try { return { ok: true, audio: `data:audio/wav;base64,${Buffer.from(await voiceSample(await ctx(), input)).toString("base64")}` }; }
  catch (e) { return { ok: false, message: plain(e) }; }
}

export async function voiceLibraryAction(company: string): Promise<{ ok: true; voices: LibraryVoiceInfo[] } | { ok: false; message: string }> {
  try { return { ok: true, voices: await voiceLibraryFor(await ctx(), company) }; }
  catch (e) { return { ok: false, message: plain(e) }; }
}

export async function createAgentAction(form: FormData): Promise<void> {
  let id: string;
  try { id = await createAgent(await ctx(), { templateId: str(form, "templateId") || undefined, branchId: str(form, "branchId") || undefined }); }
  catch (e) { return redirect(`/agents/new?error=${enc(plain(e))}`); }
  redirect(`/agents/${id}${str(form, "ai") ? "?ai=1" : ""}`);
}

export async function setStatusAction(form: FormData): Promise<void> {
  const id = str(form, "agentId"), to = str(form, "to");
  let msg = "";
  try {
    const c = await ctx();
    if (to === "active") {
      // Only an agent that already went live can be resumed here; a new one goes live after the business approves it.
      const a = /^[0-9a-f-]{36}$/i.test(id) ? (await query<{ live_version: number | null }>("select live_version from agents where id=$1 and tenant_id=$2", [id, c.tenantId]))[0] : null;
      if (!(await getSession()).isPlatformAdmin) throw new AppError("Only the platform owner can switch an agent on.", "forbidden");
      if (!a?.live_version) throw new AppError("This agent has not been live yet. Use \"Make it live\" on its Test and share tab.");
      await activateAgent(c, id); msg = "msg=Agent switched on again.";
    }
    else if (to === "paused") { await pauseAgent(c, id); msg = "msg=Agent paused."; }
    else throw new AppError("Unknown action.");
  } catch (e) { msg = `error=${enc(plain(e))}`; }
  revalidatePath("/agents");
  redirect(`${str(form, "back") === "detail" ? `/agents/${id}` : "/agents"}?${msg}`);
}

export async function removeAgentAction(form: FormData): Promise<void> {
  let msg = "msg=Agent removed. Its past calls and results are still in Results.";
  try { await removeAgent(await ctx(), str(form, "agentId")); } catch (e) { msg = `error=${enc(plain(e))}`; }
  revalidatePath("/agents");
  redirect(`/agents?${msg}`);
}

export interface SaveResult { ok: boolean; message: string; details?: string[]; version?: number; openingLine?: string; stamp?: string }
export async function saveAgentAction(agentId: string, input: AgentInput): Promise<SaveResult> {
  try {
    const r = await saveAgent(await ctx(), agentId, input);
    revalidatePath(`/agents/${agentId}`); revalidatePath("/agents");
    return { ok: true, version: r.version, openingLine: r.openingLine, stamp: r.stamp, message: r.newVersion ? `Saved as version ${r.version}. Running campaigns keep using their current version.` : "Saved." };
  } catch (e) { return { ok: false, message: plain(e), details: e instanceof AppError ? e.details : undefined }; }
}

export async function uploadKnowledgeAction(form: FormData): Promise<void> {
  const id = str(form, "agentId"), file = form.get("file");
  let msg: string;
  try {
    if (!(file instanceof File) || file.size === 0) throw new AppError("Choose a PDF, DOCX or TXT file first.");
    if (file.size > 4 * 1024 * 1024) throw new AppError("That file is too large. The limit is 4 MB.");
    const text = await extractDocumentText(new Uint8Array(await file.arrayBuffer()), file.name);
    const r = await addKnowledgeDoc(await ctx(), id, file.name, text);
    msg = `msg=${enc(`Added "${file.name}" to the knowledge base.${r.newVersion ? ` Saved as version ${r.version}; running campaigns keep their current knowledge.` : ""}`)}`;
  } catch (e) { msg = `error=${enc(plain(e))}`; }
  revalidatePath(`/agents/${id}`);
  redirect(`/agents/${id}?${msg}`);
}

export async function removeKnowledgeAction(form: FormData): Promise<void> {
  const id = str(form, "agentId");
  let msg: string;
  try { await removeKnowledgeDoc(await ctx(), id, str(form, "docId")); msg = "msg=Document removed."; } catch (e) { msg = `error=${enc(plain(e))}`; }
  revalidatePath(`/agents/${id}`);
  redirect(`/agents/${id}?${msg}`);
}

export async function simulateAction(agentId: string): Promise<{ ok: true; result: SimulationResult } | { ok: false; message: string }> {
  try { return { ok: true, result: await simulateCall(await ctx(), agentId) }; } catch (e) { return { ok: false, message: plain(e) }; }
}

export async function agentChatAction(agentId: string, messages: ChatMessage[], file?: Attached): Promise<{ ok: true; reply: string; questions: string[]; proposal: Proposal | null } | { ok: false; message: string }> {
  try { return { ok: true, ...(await chatTurn(await ctx(), agentId, messages, undefined, file)) }; } catch (e) { return { ok: false, message: plain(e) }; }
}

export async function applyProposalAction(agentId: string, patch: Proposal["patch"]): Promise<{ ok: boolean; message: string }> {
  try {
    const r = await applyProposal(await ctx(), agentId, patch);
    revalidatePath(`/agents/${agentId}`); revalidatePath("/agents");
    const note = r.dashboard ? " The dashboard design is updated as a draft: check it on the Dashboard tab." : "";
    return { ok: true, message: (r.newVersion ? `Saved as version ${r.version}. Running campaigns keep their current version.` : "Saved. Now make a test call before switching it on.") + note };
  } catch (e) { return { ok: false, message: plain(e) }; }
}

/** Talk to the saved agent through the computer's microphone: returns where the browser connects to the voice server. */
export async function browserTalkAction(agentId: string, vars: Record<string, string>): Promise<{ ok: true; url: string; seconds: number } | { ok: false; message: string }> {
  try {
    const { ctx } = await requireBuilder();
    return { ok: true, ...(await startBrowserTalk(ctx, { agentId, vars })) };
  } catch (e) { return { ok: false, message: plain(e) }; }
}

/** Ring the user's own phone with the saved agent. A normal one-contact call, so the same checks and billing apply. */
export async function testCallAction(form: FormData): Promise<void> {
  const id = str(form, "agentId");
  const vars = Object.fromEntries([...form.keys()].filter(k => k.startsWith("var_")).map(k => [k.slice(4), str(form, k)]));
  // One box fills both the name and the parent's (or customer's) name placeholder.
  const nameVar = str(form, "nameVar");
  if ((CALLED_PERSON_KEYS as readonly string[]).includes(nameVar)) vars[nameVar] = str(form, "name");
  await guarded(`/agents/${encodeURIComponent(id)}`, async () => {
    const { ctx, db } = await requireBuilder();
    const r = await createOnDemandCall(db, ctx, { agentId: id, name: str(form, "name"), phone: str(form, "phone"), vars, test: true });
    // Only the platform team may test outside calling hours; campaigns and everyone else keep to them.
    const anyHour = (await getSession()).isTeam;
    const startsNow = r.startsNow || anyHour;
    const placed = startsNow && (await dialNow(r.campaignId, { anyHour })) > 0;
    return { to: `/campaigns/${r.campaignId}`, ok: placed ? "Calling now. Your phone should ring in a few seconds. The transcript appears here after the call." : startsNow ? "The call has not started. Other calls may still be running. Pause and then resume this call to try again." : "The call is queued. Calls are only placed between 9:00 AM and 9:00 PM IST, so it will start at the next opening." };
  });
}
