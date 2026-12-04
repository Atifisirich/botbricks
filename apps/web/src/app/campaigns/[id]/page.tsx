import Link from "next/link";
import { notFound } from "next/navigation";
import { Shell, StatusBadge, btn, btnDanger, btnGhost, card, first, type SearchParams } from "@/lib/campaigns/ui";
import { requireCtx } from "@/lib/campaigns/action";
import { getCampaign, getProgress } from "@/lib/campaigns/service";
import { DAY_NAMES } from "@/lib/campaigns/rules";
import { campaignControlAction } from "./actions";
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
  const Ctl = ({ action, label, cls }: { action: string; label: string; cls: string }) => (
    <form action={campaignControlAction}><input type="hidden" name="id" value={id} /><input type="hidden" name="action" value={action} /><button className={cls}>{label}</button></form>);
  return (
    <Shell title={c.name} back={{ href: "/campaigns", label: "All campaigns" }} flash={{ error: first(sp.error), ok: first(sp.ok) }}
      subtitle={<><StatusBadge status={status} /> <span className="ml-2">Agent {c.agent_name} (v{c.agent_version}) · List {c.list_name}</span></>}
      actions={<>
        <Link className={btnGhost} href={`/results/campaign/${id}`}>View results</Link>
        {canWrite && (status === "draft" || status === "scheduled") && <Ctl action="start" label="Start" cls={btn} />}
        {canWrite && status === "running" && <Ctl action="pause" label="Pause" cls={btnGhost} />}
        {canWrite && status === "paused" && <Ctl action="resume" label="Resume" cls={btn} />}
        {canWrite && ["draft", "scheduled", "running", "paused"].includes(status) && <Ctl action="stop" label="Stop" cls={btnDanger} />}
      </>}>
      <div className="space-y-4">
        <LiveProgress id={id} initial={progress} />
        {(status === "draft") && <p className="text-sm text-slate-600">This campaign is a draft. Press Start to begin calling; calls are only placed inside the window below.</p>}
        {c.starts_on && new Date(c.starts_on) > new Date() && status === "running" && <p className="text-sm text-slate-600">Calling begins on {String(c.starts_on).slice(0, 10)}.</p>}
        <section className={card} aria-label="Settings">
          <h2 className="mb-2 font-medium">Settings</h2>
          <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
            <Row k="Calling window" v={`${hour(c.window_start)} – ${hour(c.window_end)} IST`} /><Row k="Days" v={(c.days as number[]).map(d => DAY_NAMES[d]).join(", ")} />
            <Row k="Dates" v={`${c.starts_on ? String(c.starts_on).slice(0, 10) : "from start"} to ${c.ends_on ? String(c.ends_on).slice(0, 10) : "no end date"}`} /><Row k="Calls at once" v={String(c.concurrency)} />
            <Row k="Attempts" v={`${c.max_attempts}, ${c.retry_gap_minutes} min apart`} /><Row k="Retry when" v={(c.retry_outcomes as string[]).map(o => o.replace(/_/g, " ")).join(", ") || "never"} />
          </dl>
        </section>
      </div>
    </Shell>
  );
}
const Row = ({ k, v }: { k: string; v: string }) => <div className="flex gap-2"><dt className="w-32 shrink-0 text-slate-500">{k}</dt><dd>{v}</dd></div>;
