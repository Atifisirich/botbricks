import Link from "next/link";
import { Empty, btn, btnGhost, card, first, input, istDateTime, label, type SearchParams } from "@/lib/campaigns/ui";
import { requireCtx } from "@/lib/campaigns/action";
import { getConnection, listTemplates, whatsappAvailable } from "@/lib/whatsapp";
import { addTemplateAction, deleteTemplateAction, syncTemplatesAction } from "../actions";
import { NotAvailable, TEMPLATE_STATUS, WaShell } from "../ui";

export const dynamic = "force-dynamic";

export default async function TemplatesPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { ctx, db } = await requireCtx();
  if (!(await whatsappAvailable(db, ctx.tenantId))) return <NotAvailable />;
  const [conn, rows] = await Promise.all([getConnection(db, ctx.tenantId), listTemplates(db, ctx.tenantId)]);
  const canWrite = ctx.role !== "viewer" && !ctx.readOnly && !!ctx.team;
  return (
    <WaShell title="Message templates" active="/whatsapp/templates" flash={{ error: first(sp.error), ok: first(sp.ok) }}
      subtitle="WhatsApp only lets a business start a chat (or write after 24 hours of silence) with a template that WhatsApp has approved. Create templates in Meta's WhatsApp Manager, then sync them here."
      actions={conn && canWrite ? <form action={syncTemplatesAction}><button className={btn}>Sync from WhatsApp</button></form> : undefined}>
      {!conn ? <Empty title="No WhatsApp number connected">{ctx.team ? <><Link href="/settings/integrations" className="text-brand underline">Connect a number</Link> first.</> : <>Our team sets this up. <Link href="/agents/request?kind=whatsapp" className="text-brand underline">Ask for it</Link>.</>}</Empty> : (
        <>
          {rows.length === 0 ? <Empty title="No templates yet">Press “Sync from WhatsApp”, or add one by hand below.</Empty> : (
            <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white"><table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-slate-600"><tr><th className="p-3">Name</th><th className="p-3">Language</th><th className="p-3">Status</th><th className="p-3">Text</th><th className="p-3">Source</th><th className="p-3" /></tr></thead>
              <tbody>{rows.map(t => (
                <tr key={t.id} className="border-t border-slate-100 align-top">
                  <td className="p-3 font-mono text-xs">{t.name}{t.category ? <div className="font-sans text-[11px] text-slate-500">{t.category.toLowerCase()}</div> : null}</td>
                  <td className="p-3">{t.language}</td>
                  <td className="p-3"><span className={`rounded px-2 py-0.5 text-xs font-medium ${TEMPLATE_STATUS[t.status] ?? "bg-slate-100 text-slate-700"}`}>{t.status.toLowerCase()}</span></td>
                  <td className="max-w-md p-3 text-slate-700"><p className="whitespace-pre-wrap break-words">{t.body || "—"}</p>{t.variable_count > 0 && <p className="mt-1 text-xs text-slate-500">{t.variable_count} value{t.variable_count === 1 ? "" : "s"} to fill</p>}</td>
                  <td className="p-3 text-xs text-slate-500">{t.source === "synced" ? `Synced ${istDateTime(t.synced_at)}` : "Added by hand"}</td>
                  <td className="p-3 text-right">{canWrite && <form action={deleteTemplateAction}><input type="hidden" name="id" value={t.id} /><button className="text-red-700 hover:underline">Remove</button></form>}</td>
                </tr>))}</tbody></table></div>)}

          {canWrite && (
            <form action={addTemplateAction} className={`${card} mt-6 grid gap-3 sm:grid-cols-2`}>
              <h2 className="font-medium sm:col-span-2">Add a template by hand</h2>
              <p className="-mt-2 text-xs text-slate-500 sm:col-span-2">Use this only if syncing is not possible yet. The name and language must match WhatsApp Manager exactly, and only mark it approved once WhatsApp has approved it.</p>
              <div><label htmlFor="tn" className={label}>Name</label><input id="tn" name="name" required pattern="[a-z0-9_]+" className={input} placeholder="fee_reminder" /></div>
              <div><label htmlFor="tl" className={label}>Language code</label><input id="tl" name="language" required className={input} placeholder="en, en_US, hi, te" /></div>
              <div><label htmlFor="tc" className={label}>Category</label><select id="tc" name="category" className={input}><option value="UTILITY">Utility</option><option value="MARKETING">Marketing</option><option value="AUTHENTICATION">Authentication</option></select></div>
              <div><label htmlFor="ts" className={label}>Status at WhatsApp</label><select id="ts" name="status" className={input} defaultValue="PENDING"><option value="PENDING">Pending</option><option value="APPROVED">Approved</option><option value="REJECTED">Rejected</option><option value="PAUSED">Paused</option></select></div>
              <div className="sm:col-span-2"><label htmlFor="tb" className={label}>Body text (use {"{{1}}"}, {"{{2}}"} for values)</label><textarea id="tb" name="body" required maxLength={1024} rows={3} className={input} placeholder="Hello {{1}}, this is an automated assistant from {{2}}…" /></div>
              <div className="sm:col-span-2"><button className={btnGhost}>Save template</button></div>
            </form>)}
        </>)}
    </WaShell>
  );
}
