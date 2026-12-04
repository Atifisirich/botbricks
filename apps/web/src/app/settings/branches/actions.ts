"use server";
import { revalidatePath } from "next/cache";
import { pool } from "@/lib/db";
import { assertAdmin } from "@/lib/auth/common";
import { guarded, str } from "@/lib/auth/action";
import { createBranch, deleteBranch, updateBranch } from "@/lib/auth/tenancy";
import { getSession, requireWrite } from "@/lib/session";

async function adminCtx() {
  const s = await getSession(); requireWrite(s); assertAdmin(s.role);
  return { userId: s.userId, tenantId: s.tenantId, impersonatingAdminId: s.impersonation?.adminId ?? null };
}
const done = (ok: string) => { revalidatePath("/settings/branches"); return { ok }; };
export async function createBranchAction(f: FormData) { return guarded("/settings/branches", async () => { await createBranch(pool, await adminCtx(), { name: str(f, "name"), city: str(f, "city") }); return done("Branch added."); }); }
export async function updateBranchAction(f: FormData) { return guarded("/settings/branches", async () => { await updateBranch(pool, await adminCtx(), str(f, "id"), { name: str(f, "name"), city: str(f, "city") }); return done("Branch saved."); }); }
export async function deleteBranchAction(f: FormData) { return guarded("/settings/branches", async () => { await deleteBranch(pool, await adminCtx(), str(f, "id")); return done("Branch deleted."); }); }
