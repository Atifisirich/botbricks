"use server";
import { revalidatePath } from "next/cache";
import { pool } from "@/lib/db";
import { assertAdmin } from "@/lib/auth/common";
import { guarded, str } from "@/lib/auth/action";
import { updateBusinessProfile } from "@/lib/auth/tenancy";
import { getSession, requireWrite } from "@/lib/session";

export async function updateBusinessAction(f: FormData) {
  return guarded("/settings/business", async () => {
    const s = await getSession(); requireWrite(s); assertAdmin(s.role);
    await updateBusinessProfile(pool, { userId: s.userId, tenantId: s.tenantId, impersonatingAdminId: s.impersonation?.adminId ?? null },
      { name: str(f, "name"), gstin: str(f, "gstin"), stateCode: str(f, "stateCode"), address: str(f, "address"), billingEmail: str(f, "billingEmail") });
    revalidatePath("/settings/business");
    return { ok: "Business profile saved. New invoices will use these details." };
  });
}
