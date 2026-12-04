import Link from "next/link";
import { Empty, StatusBadge, btn, btnDanger, btnGhost, first, istDateTime, type SearchParams } from "@/lib/campaigns/ui";
import { requireCtx } from "@/lib/campaigns/action";
import { listWhatsAppCampaigns, whatsappAvailable } from "@/lib/whatsapp";
import { campaignStatusAction } from "../actions";
import { NotAvailable, WaShell } from "../ui";

export const dynamic = "force-dynamic";

const ACTIONS: Record<string, { action: string; label: string; danger?: boolean }[]> = {
  draft: [{ action: "start", label: "Start" }, { action: "stop", label: "Discard", danger: true }],
  running: [{ action: "pause", label: "Pause" }, { action: "stop", label: "Stop", danger: true }],
  paused: [{ action: "resume", label: "Resume" }, { action: "stop", label: "Stop", danger: true }],
};

export default async function WaCampaigns({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { ctx, db } = await requireCtx();
  if (!(await whatsappAvailable(db, ctx.tenantId))) return <NotAvailable />;
  const rows = await listWhatsAppCampaigns(db, ctx.tenantId, ctx.branchIds);
  const canWrite = ctx.role !== "viewer" && !ctx.readOnly;
  return (
    <WaShell title="WhatsApp campaigns" active="/whatsapp/campaigns" flash={{ error: first(sp.error), ok: first(sp.ok) }}
      subtitle="Send one approved template to every contact in a list. Replies go to the Inbox and are answered by the campaign's agent. Messages go out only between 9 am and 9 pm IST; do-not-contact numbers are always skipped."
      actions={canWrite ? <Link href="/whatsapp/campaigns/new" className={btn}>New WhatsApp campaign</Link> : undefined}>
      {rows.length === 0 ? <Empty title="No WhatsApp campaigns yet" /> : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white"><table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-slate-600"><tr><th className="p-3">Campaign</th><th className="p-3">Status</th><th className="p-3">Template</th><th className="p-3">Agent</th><th className="p-3">Sent</th><th className="p-3">Created</th><th className="p-3" /></tr></thead>
          <tbody>{rows.map(c => (
            <tr key={c.id} className="border-t border-slate-100">
              <td className="p-3"><Link href={`/results/campaign/${c.id}`} className="font-medium text-brand">{c.name}</Link></td>
              <td className="p-3"><StatusBadge status={c.status} /></td>
              <td className="p-3 font-mono text-xs">{c.template}</td>
              <td className="p-3">{c.agent_name}</td>
              <td className="p-3">{c.sent} / {c.total - c.skipped}{c.skipped ? <div className="text-xs text-slate-500">{c.skipped} do not contact</div> : null}</td>
              <td className="p-3 text-slate-600">{istDateTime(c.created_at)}</td>
              <td className="p-3"><div className="flex justify-end gap-2">{canWrite && (ACTIONS[c.status] ?? []).map(a => (
                <form key={a.action} action={campaignStatusAction}><input type="hidden" name="id" value={c.id} /><input type="hidden" name="action" value={a.action} />
                  <button className={a.danger ? btnDanger : btnGhost}>{a.label}</button></form>))}</div></td>
            </tr>))}</tbody></table></div>)}
    </WaShell>
  );
}
