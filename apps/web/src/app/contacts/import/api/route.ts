import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCtx } from "@/lib/campaigns/action";
import { UserError, assertWrite, userMessage } from "@/lib/campaigns/common";
import { parseUpload } from "@/lib/contacts/parse";
import { applyMapping, guessMapping, normalizeTags, validateMapping } from "@/lib/contacts/mapping";
import { importContacts, planImport } from "@/lib/contacts/import";

export const dynamic = "force-dynamic";

const Mapping = z.object({ name: z.string(), phone: z.string(), tags: z.string().optional(), custom: z.record(z.string(), z.string()) });
const LIMIT = 50;

/** One endpoint for the import wizard (route handlers, unlike server actions, accept files bigger than 1 MB). */
export async function POST(req: Request) {
  try {
    const { ctx, db } = await requireCtx();
    assertWrite(ctx);
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw new UserError("Choose a CSV or Excel file first.");
    if (file.size > 5 * 1024 * 1024) throw new UserError("This file is larger than 5 MB. Please split it into smaller files.");
    const sheet = await parseUpload(file.name, new Uint8Array(await file.arrayBuffer()));
    const intent = String(form.get("intent") ?? "parse");

    if (intent === "parse") {
      return NextResponse.json({ headers: sheet.headers, total: sheet.rows.length, truncated: sheet.truncated, sample: sheet.rows.slice(0, 5), mapping: guessMapping(sheet.headers) });
    }

    const parsed = Mapping.safeParse(JSON.parse(String(form.get("mapping") ?? "{}")));
    if (!parsed.success) throw new UserError("Please choose the name and phone columns.");
    const errs = validateMapping(parsed.data, sheet.headers);
    if (errs.length) throw new UserError(errs[0]!);
    const rows = applyMapping(sheet.rows, parsed.data);

    if (intent === "preview") {
      const plan = await planImport(db, ctx.tenantId, rows);
      return NextResponse.json({ total: rows.length, willImport: plan.valid.length, invalid: plan.invalid.length, duplicates: plan.duplicates.length, dnc: plan.dncBlocked.length, folded: plan.folded, withSiblings: plan.withSiblings,
        problems: [...plan.invalid, ...plan.duplicates].sort((a, b) => a.row - b.row).slice(0, LIMIT) });
    }
    if (intent === "import") {
      const listId = String(form.get("listId") ?? "") || undefined;
      const r = await importContacts(db, ctx, { listId, branchId: String(form.get("branchId") ?? "") || null, newListName: String(form.get("newListName") ?? ""), listTags: normalizeTags(String(form.get("listTags") ?? "")), contactTags: normalizeTags(String(form.get("contactTags") ?? "")), rows });
      return NextResponse.json({ listId: r.listId, imported: r.imported, alreadyInList: r.alreadyInList, invalid: r.invalid.length, duplicates: r.duplicates.length, dnc: r.dncBlocked.length, folded: r.folded, withSiblings: r.withSiblings,
        problems: [...r.invalid, ...r.duplicates].sort((a, b) => a.row - b.row).slice(0, LIMIT) });
    }
    throw new UserError("Unknown step.");
  } catch (e) {
    if (!(e instanceof UserError)) console.error("import failed", e);
    return NextResponse.json({ error: userMessage(e) }, { status: e instanceof UserError ? 400 : 500 });
  }
}
