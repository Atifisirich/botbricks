import { redirect } from "next/navigation";
import { Shell, first, type SearchParams } from "@/lib/campaigns/ui";
import { requireCtx } from "@/lib/campaigns/action";
import { listsWithCounts } from "@/lib/contacts/lists";
import { allowedBranches } from "@/lib/auth/branch";
import ImportWizard from "./ImportWizard";

export const dynamic = "force-dynamic";

export default async function ImportPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { ctx, db } = await requireCtx();
  if (ctx.role === "viewer") redirect("/contacts?error=" + encodeURIComponent("Your role is read-only, so you cannot import contacts."));
  const lists = await listsWithCounts(db, ctx.tenantId, ctx.branchIds);
  const branches = await allowedBranches(db, ctx.tenantId, ctx.branchIds);
  return (
    <Shell title="Import contacts" back={{ href: "/contacts", label: "Contacts" }} subtitle="Upload a CSV or Excel (.xlsx) file, tell us which column is which, then review before importing.">
      <ImportWizard branches={branches} restricted={!!ctx.branchIds?.length} lists={lists.map(l => ({ id: l.id, name: l.name }))} initialListId={first(sp.list)} />
    </Shell>
  );
}
