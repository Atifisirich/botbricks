import Link from "next/link";
import { pool } from "@/lib/db";
import { latestReview, testCalls } from "@/lib/studio";
import { listTestNumbers, usageOf } from "@/lib/testing";
import { dateTimeIst, formatInr } from "@/lib/billing/format";
import { copyAgentAction, goLiveAction, recordApprovalAction, sendAgentAction, stopTestingAction, testLimitAction, useVersionAction } from "@/app/studio/actions";
import { TestCallList, TestNumbers } from "./TestKit";

/** The team's "Test and share" tab: where the agent stands, what the client has tried, and the next step. */
export default async function SharePanel({ tenantId, businessName, agentId, agentName, currentVersion, liveVersion, status, versions, owner, userId }: {
  tenantId: string; businessName: string; agentId: string; agentName: string; currentVersion: number; liveVersion: number | null; status: string;
  versions: { version: number; createdAt: string }[]; owner: boolean; userId: string;
}) {
  const [review, usage, numbers, calls, tried, others] = await Promise.all([
    latestReview(pool, tenantId, { agentId }), usageOf(pool, tenantId, agentId), listTestNumbers(pool, tenantId), testCalls(pool, tenantId, agentId),
    pool.query("select 1 from conversations v join campaigns c on c.id=v.campaign_id and c.is_test where v.tenant_id=$1 and v.agent_id=$2 and v.agent_version=$3 and v.status='completed' limit 1", [tenantId, agentId, currentVersion]),
    pool.query("select id, name from tenants where id <> $1 order by name limit 200", [tenantId]).then(r => r.rows as { id: string; name: string }[]),
  ]);
  const open = review && ["waiting", "approved", "changes"].includes(review.status) ? review : null;
  const live = (status === "active" || status === "paused") && liveVersion != null;
  const upToDate = live && liveVersion === currentVersion && !open;
  const back = `/agents/${agentId}?tab=test`;
  const hidden = <><input type="hidden" name="back" value={back} /><input type="hidden" name="agentId" value={agentId} />{review && <input type="hidden" name="reviewId" value={review.id} />}</>;
  const message = `Hello, you have made ${usage.client.answered} of your ${usage.limit} free test calls for ${agentName}. If it is working well, shall we make it live?`;
  const rows: [string, number, number][] = [
    ["Calls tried", usage.client.tries, usage.team.tries], ["Answered", usage.client.answered, usage.team.answered],
    ["Minutes", Math.ceil(usage.client.seconds / 60), Math.ceil(usage.team.seconds / 60)],
  ];
  return (
    <div className="space-y-6">
      <section className="card border-brand-200" aria-labelledby="stage-h">
        <h2 id="stage-h" className="card-title">Where it stands</h2>
        <p className="mt-1 text-sm text-slate-700">
          {upToDate ? <>Live in one of {businessName}&apos;s slots, and nothing newer is saved.</>
            : open?.status === "approved" ? <><b>{businessName} said okay</b>{open.byTeam ? " (recorded by your team)" : ""}.</>
            : open?.status === "changes" ? <><b>{businessName} asked for changes.</b></>
            : open ? <>In test mode with {businessName} since {dateTimeIst(open.sentAt)}.</>
            : live ? <>Live with version {liveVersion}. Your newer changes are not with the business yet.</>
            : <>Only your team can see it. {businessName} sees &quot;being built&quot;.</>}
          {live && !upToDate && <> Real calls keep using version {liveVersion}.</>}
        </p>
        {open?.customerNote && <p className="mt-2 whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-sm text-slate-800">{open.customerNote}</p>}

        <div className="mt-3 flex flex-wrap items-start gap-3">
          {!open && !upToDate && (
            <form action={sendAgentAction} className="flex flex-1 basis-80 flex-wrap items-end gap-2">
              {hidden}
              <label className="min-w-[14rem] flex-1"><span className="label">Note to the business (optional)</span><input name="note" maxLength={1000} className="input" placeholder="What to try or listen for" /></label>
              <button className={owner ? "btn-secondary" : "btn-primary"}>Give in test mode</button>
            </form>)}
          {!upToDate && owner && <form action={goLiveAction} className="self-end">{hidden}<button className="btn-primary">Make it live</button></form>}
          {open && <form action={stopTestingAction} className="self-end">{hidden}<button className="btn-secondary">Take back from testing</button></form>}
        </div>
        {!upToDate && !tried.rowCount && <p className="mt-2 text-sm text-amber-800">No test call of this latest version has been answered yet. Try one before it goes live.</p>}
        {!upToDate && !owner && <p className="mt-2 text-xs text-slate-500">Only the platform owner can make an agent live.</p>}
        {open?.status === "waiting" && (
          <details className="mt-3">
            <summary className="cursor-pointer text-sm font-medium text-brand">They answered by phone or in person</summary>
            <form action={recordApprovalAction} className="mt-2 space-y-2">
              {hidden}
              <label className="block"><span className="label">Who said what, and when</span><input name="note" required maxLength={1000} className="input" placeholder="Principal said okay on the phone, 3 pm" /></label>
              <div className="flex flex-wrap gap-2"><button name="decision" value="approved" className="btn-secondary">Record &quot;okay&quot;</button><button name="decision" value="changes" className="btn-secondary">Record changes asked</button></div>
            </form>
          </details>)}
      </section>

      <section className="card" aria-labelledby="usage-h">
        <h2 id="usage-h" className="card-title">Test usage</h2>
        <p className="mt-1 text-sm text-slate-600">Test calls are never charged to the business.</p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm tabular-nums">
            <thead className="text-slate-500"><tr><th className="py-1 pr-3 font-medium"><span className="sr-only">Measure</span></th><th className="py-1 pr-3 font-medium">Client</th><th className="py-1 pr-3 font-medium">Your team</th><th className="py-1 font-medium">Total</th></tr></thead>
            <tbody>
              {rows.map(([k, c, t]) => <tr key={k} className="border-t border-slate-100"><th scope="row" className="py-1.5 pr-3 font-medium">{k}</th><td>{c}</td><td>{t}</td><td>{c + t}</td></tr>)}
              {owner && <tr className="border-t border-slate-100"><th scope="row" className="py-1.5 pr-3 font-medium">Cost to you</th><td>{formatInr(usage.client.costPaise)}</td><td>{formatInr(usage.team.costPaise)}</td><td>{formatInr(usage.client.costPaise + usage.team.costPaise)}</td></tr>}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-sm"><b className="tabular-nums">{usage.left}</b> of {usage.limit} free calls left for the client.</p>
        {owner && <form action={testLimitAction} className="mt-2 flex flex-wrap items-end gap-2">{hidden}
          <label><span className="label">Client&apos;s limit (answered calls)</span><input name="limit" type="number" min={0} max={1000} defaultValue={usage.limit} key={usage.limit} className="input !w-32" /></label>
          <button className="btn-secondary">Save limit</button></form>}
        <label className="mt-3 block"><span className="label">Message you can send them</span><textarea readOnly rows={2} className="input" value={message} /></label>
      </section>

      <section className="card" aria-labelledby="tcalls-h">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 id="tcalls-h" className="card-title">Test calls</h2>
          <Link href={`/agents/${agentId}/test-dashboard`} className="btn-secondary">Open the test dashboard</Link></div>
        <div className="mt-3"><TestCallList calls={calls} /></div>
        <h3 className="mt-4 text-sm font-semibold">The business&apos;s test numbers</h3>
        <div className="mt-1"><TestNumbers numbers={numbers} back={back} canEdit /></div>
      </section>

      <section className="card" aria-labelledby="more-h">
        <h2 id="more-h" className="card-title">Versions and copies</h2>
        <ul className="mt-2 divide-y divide-slate-100 text-sm">{versions.slice(0, 8).map(v => (
          <li key={v.version} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
            <span>Version {v.version}, {dateTimeIst(new Date(v.createdAt))}{v.version === currentVersion ? " (saved now)" : ""}{v.version === liveVersion ? " (live)" : ""}</span>
            {owner && live && v.version !== liveVersion && v.version < currentVersion && <form action={useVersionAction}>{hidden}<input type="hidden" name="version" value={v.version} /><button className="text-brand hover:underline">Use for real calls again</button></form>}
          </li>))}</ul>
        {others.length > 0 && <form action={copyAgentAction} key={userId} className="mt-3 flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3">{hidden}
          <label className="min-w-[14rem] flex-1"><span className="label">Copy this agent to another business</span>
            <select name="toTenant" required defaultValue="" className="input"><option value="" disabled>Choose a business…</option>{others.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
          <button className="btn-secondary">Copy</button>
        </form>}
      </section>
    </div>
  );
}
