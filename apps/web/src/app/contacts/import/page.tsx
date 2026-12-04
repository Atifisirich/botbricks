import { redirect } from "next/navigation";
import { Shell, first, type SearchParams } from "@/lib/campaigns/ui";
import { requireCtx } from "@/lib/campaigns/action";
import { listsWithCounts } from "@/lib/contacts/lists";
import ImportWizard from "./ImportWizard";

export const dynamic = "force-dynamic";

export default async function ImportPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { ctx, db } = await requireCtx();
  if (ctx.role === "viewer") redirect("/contacts?error=" + encodeURIComponent("Your role is read-only, so you cannot import contacts."));
  const lists = await listsWithCounts(db, ctx.tenantId);
  return (
    <Shell title="Import contacts" back={{ href: "/contacts", label: "Contacts" }} subtitle="Upload a CSV or Excel (.xlsx) file, tell us which column is which, then review before importing.">
      <ImportWizard lists={lists.map(l => ({ id: l.id, name: l.name }))} initialListId={first(sp.list)} />
    </Shell>
  );
}
