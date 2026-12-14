import Link from "next/link";
import { notFound } from "next/navigation";
import { Shell, StatusBadge, btn, btnDanger, btnGhost, card, first, type SearchParams } from "@/lib/campaigns/ui";
import { requireCtx } from "@/lib/campaigns/action";
import { getCampaign, getPackMaxConcurrent, getProgress } from "@/lib/campaigns/service";
import { DAY_NAMES } from "@/lib/campaigns/rules";
import { campaignConcurrencyAction, campaignControlAction } from "./actions";
import LiveProgress from "./LiveProgress";

export const dynamic = "force-dynamic";
const hour = (h: number) => `${h % 12 === 0 ? 12 : h % 12}:00 ${h < 12 ? "AM" : "PM"}`;

export default async function CampaignPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { id } = await params; const sp = await searchParams;
  const { ctx, db } = await requireCtx();
  const c = await getCampaign(db, ctx.tenantId, id, ctx.branchIds);
  if (!c) notFound();
  const progress = await getProgress(db, ctx.tenantId, id, ctx.branchIds);
  if (!progress) notFound();
  const status = progress.status;
  const canWrite = ctx.role !== "viewer";
  const canExport = !!(await db.query("select exports_enabled from tenants where id=$1", [ctx.tenantId])).rows[0]?.exports_enabled;
  const maxAtOnce = await getPackMaxConcurrent(db, ctx.tenantId);
  const talking = Number((await db.query("select count(*)::int n from conversations where campaign_id=$1 and tenant_id=$2 and status in ('queued','in_progress')", [id, ctx.tenantId])).rows[0]?.n ?? 0);
  const Ctl = ({ action, label, cls }: { action: string; label: string; cls: string }) => (
    <form action={campaignControlAction}><input type="hidden" name="id" value={id} /><input type="hidden" name="action" value={action} /><button className={cls}>{label}</button></form>);
  return (
    <Shell title={c.name} back={{ href: "/campaigns", label: "All campaigns" }} flash={{ error: first(sp.error), ok: first(sp.ok) }}
      subtitle={<><StatusBadge status={status} /> <span className="ml-2">Agent {c.agent_name} (v{c.agent_version}) · List {c.list_name}</span></>}
      actions={<>
        <Link className={btn} href={`/campaigns/${id}/dashboard`}>Dashboard</Link>
        {canExport && !c.is_test && <a className={btnGhost} href={`/campaigns/counsellor-list?campaign=${id}`}>Counsellor call list (Excel)</a>}
        {canWrite && (status === "draft" || status === "scheduled") && <Ctl action="start" label="Start" cls={btn} />}
        {canWrite && status === "running" && <Ctl action="pause" label="Pause" cls={btnGhost} />}
        {canWrite && status === "paused" && <Ctl action="resume" label="Resume" cls={btn} />}
        {canWrite && ["draft", "scheduled", "running", "paused"].includes(status) && <Ctl action="stop" label="Stop" cls={btnDanger} />}
      </>}>
      <div className="space-y-4">
        <LiveProgress id={id} initial={progress} />
        {status === "paused" && talking > 0 && <p role="status" className="text-sm text-amber-800">Paused. {talking} call{talking === 1 ? " is" : "s are"} still in progress and will finish. No new calls will start.</p>}
        {(status === "draft") && <p className="text-sm text-slate-600">This campaign is a draft. Press Start to begin calling; calls are only placed inside the window below.</p>}
        {c.starts_on && new Date(c.starts_on) > new Date() && status === "running" && <p className="text-sm text-slate-600">Calling begins on {String(c.starts_on).slice(0, 10)}.</p>}
        <section className={card} aria-label="Settings">
          <h2 className="mb-2 font-medium">Settings</h2>
          <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
            <Row k="Calling window" v={`${hour(c.window_start)} – ${hour(c.window_end)} IST`} /><Row k="Days" v={(c.days as number[]).map(d => DAY_NAMES[d]).join(", ")} />
            <Row k="Dates" v={`${c.starts_on ? String(c.starts_on).slice(0, 10) : "from start"} to ${c.ends_on ? String(c.ends_on).slice(0, 10) : "no end date"}`} /><Row k="Calls at once" v={String(c.concurrency)} />
            <Row k="Attempts" v={`${c.max_attempts}, ${c.retry_gap_minutes} min apart`} /><Row k="Retry when" v={(c.retry_outcomes as string[]).map(o => o.replace(/_/g, " ")).join(", ") || "never"} />
          </dl>
          {canWrite && ["draft", "scheduled", "running", "paused"].includes(status) && (
            <form action={campaignConcurrencyAction} className="mt-3 flex flex-wrap items-end gap-2 border-t pt-3 text-sm">
              <input type="hidden" name="id" value={id} />
              <label className="flex flex-col gap-1">Calls at the same time (up to {maxAtOnce})
                <input name="concurrency" type="number" min={1} max={maxAtOnce} required defaultValue={Math.min(c.concurrency, maxAtOnce)} key={c.concurrency} className="w-32 rounded border px-2 py-1" /></label>
              <button className={btnGhost}>Change</button>
            </form>)}
        </section>
      </div>
    </Shell>
  );
}
const Row = ({ k, v }: { k: string; v: string }) => <div className="flex gap-2"><dt className="w-32 shrink-0 text-slate-500">{k}</dt><dd>{v}</dd></div>;
