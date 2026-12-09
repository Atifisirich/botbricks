import { Shell, Empty, btn, first, input, type SearchParams } from "@/lib/campaigns/ui";
import { requireBuilder, requireCtx, guarded } from "@/lib/campaigns/action";
import { attachInboundNumber, listCampaignAgents, listPhoneNumbers } from "@/lib/campaigns/service";

export const dynamic = "force-dynamic";

async function attach(f: FormData) {
  "use server";
  return guarded("/campaigns/inbound", async () => {
    const { ctx, db } = await requireBuilder();
    const agentId = String(f.get("agentId") ?? "");
    await attachInboundNumber(db, ctx, String(f.get("id") ?? ""), agentId || null);
    return { ok: agentId ? "Number attached. Callers will now reach this agent." : "Number detached." };
  });
}

export default async function InboundPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { ctx, db } = await requireCtx();
  const [numbers, agents] = await Promise.all([listPhoneNumbers(db, ctx.tenantId, ctx.branchIds), listCampaignAgents(db, ctx.tenantId, ctx.branchIds)]);
  const canWrite = ctx.role !== "viewer" && !!ctx.team;
  return (
    <Shell title="Inbound numbers" back={{ href: "/campaigns", label: "Campaigns" }} flash={{ error: first(sp.error), ok: first(sp.ok) }}
      subtitle="Attach a phone number to an agent so people can call in, for example an admissions helpline.">
      {numbers.length === 0 ? <Empty title="No phone numbers yet">Phone numbers are provided by BotBricks. Contact support to get one assigned to your account.</Empty> : (
        <div className="space-y-2">{numbers.map(n => (
          <form key={n.id} action={attach} className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-white p-3">
            <input type="hidden" name="id" value={n.id} />
            <div className="min-w-[10rem]"><div className="font-medium">{n.e164}</div><div className="text-xs text-slate-500">{n.provider} · {n.direction === "both" ? "inbound and outbound" : n.direction}</div></div>
            <div className="min-w-[12rem] flex-1"><label className="mb-1 block text-xs text-slate-500" htmlFor={`a${n.id}`}>Answered by</label>
              <select id={`a${n.id}`} name="agentId" className={input} defaultValue={n.agent_id ?? ""} disabled={!canWrite || n.direction === "outbound"}><option value="">No agent (not answered)</option>{agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
            {canWrite && n.direction !== "outbound" && <button className={btn}>Save</button>}
          </form>))}</div>)}
    </Shell>
  );
}
