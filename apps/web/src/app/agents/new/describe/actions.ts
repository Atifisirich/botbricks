"use server";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { AppError } from "@/lib/agents/schema";
import { assistantDraft, assistantQuestions, MAX_DOCUMENT_CHARS, type Brief } from "@/lib/agents/assistant";
import { extractDocumentText } from "@/lib/agents/extract";
import type { Ctx } from "@/lib/agents/store";
import { TEAM_ONLY } from "@/lib/studio";

async function ctx(): Promise<Ctx> {
  const s = await getSession();
  if (!s.isTeam) throw new AppError(TEAM_ONLY, "forbidden");
  return { tenantId: s.tenantId, userId: s.userId, role: s.role, branchIds: s.branchIds };
}
const plain = (e: unknown) => { if (e instanceof AppError) return e.message; console.error(e); return "Something went wrong on our side. Please try again in a moment."; };

export async function questionsAction(brief: Brief): Promise<{ ok: true; questions: string[] } | { ok: false; message: string }> {
  try { return { ok: true, questions: await assistantQuestions(await ctx(), brief) }; } catch (e) { return { ok: false, message: plain(e) }; }
}

/** Read an uploaded requirements file into text. Nothing is saved until the draft is written. */
export async function readDocumentAction(form: FormData): Promise<{ ok: true; name: string; text: string; cut: boolean } | { ok: false; message: string }> {
  try {
    const s = await ctx(), file = form.get("file");
    if (s.role === "viewer") throw new AppError("Your role is read-only.");
    if (!(file instanceof File) || file.size === 0) throw new AppError("Choose a PDF, DOCX or TXT file first.");
    const text = await extractDocumentText(new Uint8Array(await file.arrayBuffer()), file.name);
    return { ok: true, name: file.name, text: text.slice(0, MAX_DOCUMENT_CHARS), cut: text.length > MAX_DOCUMENT_CHARS };
  } catch (e) { return { ok: false, message: plain(e) }; }
}

/** Redirects to the new draft; only returns when something went wrong. */
export async function draftAction(brief: Brief, branchId?: string): Promise<{ ok: false; message: string }> {
  let id: string;
  try { id = await assistantDraft(await ctx(), brief, branchId); } catch (e) { return { ok: false, message: plain(e) }; }
  redirect(`/agents/${id}?msg=${encodeURIComponent("Here is your draft. Check every line, call your own phone to hear it, then activate it.")}`);
}
