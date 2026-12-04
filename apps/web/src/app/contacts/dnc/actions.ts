"use server";
import { guarded, requireCtx } from "@/lib/campaigns/action";
import { addDnc, removeDnc } from "@/lib/contacts/dnc";

export async function addDncAction(f: FormData) {
  return guarded("/contacts/dnc", async () => {
    const { ctx, db } = await requireCtx();
    const r = await addDnc(db, ctx, String(f.get("phones") ?? ""), String(f.get("reason") ?? ""), String(f.get("branchId") ?? "") || null);
    const parts = [`${r.added} added`];
    if (r.alreadyListed) parts.push(`${r.alreadyListed} already on the list`);
    if (r.invalid.length) parts.push(`${r.invalid.length} not valid Indian numbers (${r.invalid.slice(0, 3).join(", ")}${r.invalid.length > 3 ? "…" : ""})`);
    return { ok: parts.join(", ") + "." };
  });
}
export async function removeDncAction(f: FormData) {
  return guarded("/contacts/dnc", async () => { const { ctx, db } = await requireCtx(); await removeDnc(db, ctx, String(f.get("id") ?? "")); return { ok: "Number removed." }; });
}
