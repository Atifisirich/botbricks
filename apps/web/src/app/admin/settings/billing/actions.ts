"use server";
import { guarded } from "@/lib/campaigns/action";
import { UserError } from "@/lib/campaigns/common";
import { pool } from "@/lib/db";
import { getSession } from "@/lib/session";
import { parseSellerInput, saveSellerSettings } from "@/lib/compliance/seller";

export async function saveSellerAction(f: FormData): Promise<never> {
  return guarded("/admin/settings/billing", async () => {
    const s = await getSession();
    if (!s.isPlatformAdmin) throw new UserError("Only a super admin can change these details.");
    await saveSellerSettings(pool, s.userId, parseSellerInput(f));
    return { ok: "Seller details saved. New invoices use them; issued invoices are unchanged." };
  });
}
