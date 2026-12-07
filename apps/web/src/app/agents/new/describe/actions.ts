"use server";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { AppError } from "@/lib/agents/schema";
import { assistantDraft, assistantQuestions, type Brief } from "@/lib/agents/assistant";
import type { Ctx } from "@/lib/agents/store";

async function ctx(): Promise<Ctx> { const s = await getSession(); return { tenantId: s.tenantId, userId: s.userId, role: s.role, branchIds: s.branchIds }; }
const plain = (e: unknown) => { if (e instanceof AppError) return e.message; console.error(e); return "Something went wrong on our side. Please try again in a moment."; };

export async function questionsAction(brief: Brief): Promise<{ ok: true; questions: string[] } | { ok: false; message: string }> {
  try { return { ok: true, questions: await assistantQuestions(await ctx(), brief) }; } catch (e) { return { ok: false, message: plain(e) }; }
}

/** Redirects to the new draft; only returns when something went wrong. */
export async function draftAction(brief: Brief, branchId?: string): Promise<{ ok: false; message: string }> {
  let id: string;
  try { id = await assistantDraft(await ctx(), brief, branchId); } catch (e) { return { ok: false, message: plain(e) }; }
  redirect(`/agents/${id}?msg=${encodeURIComponent("Here is your draft. Check every line, call your own phone to hear it, then activate it.")}`);
}
