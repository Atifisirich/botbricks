"use server";
import { guarded, requireCtx } from "@/lib/campaigns/action";
import { addContact } from "@/lib/contacts/import";
import { deleteContact, deleteList, updateList } from "@/lib/contacts/lists";
import { normalizeTags } from "@/lib/contacts/mapping";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");

export async function addContactAction(f: FormData) {
  const list = str(f, "list"); const back = `/contacts/lists/${list}`;
  return guarded(back, async () => {
    const { ctx, db } = await requireCtx();
    await addContact(db, ctx, list, str(f, "name"), str(f, "phone"), normalizeTags(str(f, "tags")));
    return { ok: "Contact added." };
  });
}
export async function deleteContactAction(f: FormData) {
  const list = str(f, "list");
  return guarded(`/contacts/lists/${list}`, async () => { const { ctx, db } = await requireCtx(); await deleteContact(db, ctx, str(f, "id")); return { ok: "Contact removed." }; });
}
export async function updateListAction(f: FormData) {
  const list = str(f, "list");
  return guarded(`/contacts/lists/${list}`, async () => { const { ctx, db } = await requireCtx(); await updateList(db, ctx, list, str(f, "name"), normalizeTags(str(f, "tags"))); return { ok: "List saved." }; });
}
export async function deleteListAction(f: FormData) {
  const list = str(f, "list");
  return guarded(`/contacts/lists/${list}`, async () => { const { ctx, db } = await requireCtx(); await deleteList(db, ctx, list); return { to: "/contacts", ok: "List deleted." }; });
}
