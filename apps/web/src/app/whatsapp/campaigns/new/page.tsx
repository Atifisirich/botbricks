import Link from "next/link";
import { Empty, btn, btnGhost, card, first, input, label, type SearchParams } from "@/lib/campaigns/ui";
import { requireCtx } from "@/lib/campaigns/action";
import { listsWithCounts } from "@/lib/contacts/lists";
import { listTemplates, listWhatsAppAgents, whatsappAvailable } from "@/lib/whatsapp";
import { createCampaignAction } from "../../actions";
import { NotAvailable, WaShell } from "../../ui";

export const dynamic = "force-dynamic";

/** Two steps without client code: pick the template (GET), then map its {{n}} values and the rest (POST). */
export default async function NewWaCampaign({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { ctx, db } = await requireCtx();
  if (!(await whatsappAvailable(db, ctx.tenantId))) return <NotAvailable />;
  const [templates, agents, lists, keys] = await Promise.all([
    listTemplates(db, ctx.tenantId).then(t => t.filter(x => x.status === "APPROVED")),
    listWhatsAppAgents(db, ctx.tenantId, ctx.branchIds).then(a => a.filter(x => x.enabled)),
    listsWithCounts(db, ctx.tenantId, ctx.branchIds),
    db.query("select distinct k from contacts, jsonb_object_keys(custom) k where tenant_id=$1 limit 50", [ctx.tenantId]).then(r => r.rows.map(x => String(x.k)).sort())]);
  const tpl = templates.find(t => t.id === first(sp.template));
  const flash = { error: first(sp.error), ok: first(sp.ok) };
  if (!templates.length || !agents.length || !lists.length) return (
    <WaShell title="New WhatsApp campaign" active="/whatsapp/campaigns" flash={flash}>
      <Empty title="A few things are needed first">
        <ul className="mt-2 space-y-1 text-left sm:mx-auto sm:w-fit">
          <li>{templates.length ? "✓" : "•"} An approved template — <Link href="/whatsapp/templates" className="text-brand underline">templates</Link></li>
          <li>{agents.length ? "✓" : "•"} An agent switched on for WhatsApp — on the agent&apos;s page under “WhatsApp”</li>
          <li>{lists.length ? "✓" : "•"} A contact list — <Link href="/contacts" className="text-brand underline">contacts</Link></li>
        </ul>
      </Empty>
    </WaShell>);
  const options = [{ v: "contact_name", l: "Contact name" }, { v: "business_name", l: "Your business name" }, ...keys.map(k => ({ v: `custom:${k}`, l: `Contact column: ${k}` })), { v: "text", l: "Fixed text…" }];
  return (
    <WaShell title="New WhatsApp campaign" active="/whatsapp/campaigns" flash={flash}>
      <form method="get" className={`${card} mb-4 flex flex-wrap items-end gap-3`}>
        <div className="min-w-0 flex-1"><label htmlFor="template" className={label}>1. Template (approved only)</label>
          <select id="template" name="template" defaultValue={tpl?.id ?? ""} className={input} required>
            <option value="" disabled>Choose a template</option>
            {templates.map(t => <option key={t.id} value={t.id}>{t.name} ({t.language})</option>)}
          </select></div>
        <button className={btnGhost}>{tpl ? "Change" : "Next"}</button>
      </form>
      {tpl && (
        <form action={createCampaignAction} className={`${card} grid gap-4 sm:grid-cols-2`}>
          <input type="hidden" name="templateId" value={tpl.id} />
          <div className="rounded-md bg-green-50 p-3 text-sm sm:col-span-2"><span className="text-xs font-medium text-slate-500">Message</span><p className="whitespace-pre-wrap">{tpl.body || `[${tpl.name}]`}</p></div>
          {Array.from({ length: tpl.variable_count }, (_, i) => (
            <div key={i} className="grid gap-2 sm:col-span-2 sm:grid-cols-2">
              <div><label htmlFor={`var${i}`} className={label}>{`{{${i + 1}}}`} is</label>
                <select id={`var${i}`} name="var" className={input} defaultValue={i === 0 ? "contact_name" : i === 1 ? "business_name" : "text"}>{options.map(o => <option key={o.v} value={o.v}>{o.l}</option>)}</select></div>
              <div><label htmlFor={`text${i}`} className={label}>Fixed text (if chosen)</label><input id={`text${i}`} name={`text${i}`} maxLength={200} className={input} /></div>
            </div>))}
          <div><label htmlFor="name" className={label}>2. Campaign name</label><input id="name" name="name" required maxLength={120} className={input} placeholder="December fee reminder" /></div>
          <div><label htmlFor="agentId" className={label}>Agent that answers replies</label>
            <select id="agentId" name="agentId" required className={input}>{agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
          <div><label htmlFor="listId" className={label}>Contact list</label>
            <select id="listId" name="listId" required className={input}>{lists.map(l => <option key={l.id} value={l.id}>{l.name} ({l.contacts})</option>)}</select></div>
          <div><label htmlFor="startsOn" className={label}>Start date (optional)</label><input id="startsOn" name="startsOn" type="date" className={input} /></div>
          <div><label htmlFor="ws" className={label}>Send from (IST)</label><input id="ws" name="windowStart" type="number" min={9} max={20} defaultValue={9} className={input} /></div>
          <div><label htmlFor="we" className={label}>Until (IST)</label><input id="we" name="windowEnd" type="number" min={10} max={21} defaultValue={21} className={input} /></div>
          <p className="text-xs text-slate-500 sm:col-span-2">Saved as a draft; start it from the campaigns list. Each conversation is charged from your wallet per the WhatsApp rate card (plus a per-template-message charge). Numbers on the do-not-contact list are skipped.</p>
          <div className="sm:col-span-2"><button className={btn}>Save draft</button></div>
        </form>)}
    </WaShell>
  );
}
