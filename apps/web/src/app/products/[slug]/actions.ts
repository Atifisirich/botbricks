"use server";
import { guarded, requireCtx } from "@/lib/campaigns/action";
import { registerInterest, withdrawInterest } from "@/lib/interest";

export async function notifyMeAction(f: FormData): Promise<never> {
  const slug = String(f.get("slug") ?? "");
  return guarded(`/products/${encodeURIComponent(slug)}`, async () => {
    const { ctx, db } = await requireCtx();
    await registerInterest(db, ctx, slug, String(f.get("note") ?? ""));
    return { ok: "Thanks. We will let you know when this is ready." };
  });
}

export async function withdrawInterestAction(f: FormData): Promise<never> {
  const slug = String(f.get("slug") ?? "");
  return guarded(`/products/${encodeURIComponent(slug)}`, async () => {
    const { ctx, db } = await requireCtx();
    await withdrawInterest(db, ctx, slug);
    return { ok: "Removed. You will not be notified." };
  });
}
