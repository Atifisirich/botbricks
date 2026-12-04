import { Shell, Empty, StatusBadge, btn, btnDanger, btnGhost, card, input, label, istDateTime, first, type SearchParams } from "@/lib/campaigns/ui";
import { requireCtx } from "@/lib/campaigns/action";
import { WEBHOOK_EVENTS, listApiKeys, listWebhookDeliveries, listWebhooks } from "@/lib/integrations";
import { allowedBranches, isRestricted } from "@/lib/auth/branch";
import { gbpAccess } from "@/lib/gbp";
import ActionForm from "./ActionForm";
import WhatsAppSettings from "@/app/whatsapp/WhatsAppSettings";
import { createApiKeyAction, createWebhookAction, deleteWebhookAction, revokeApiKeyAction, rotateWebhookAction, toggleWebhookAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function IntegrationsPage({ searchParams }: { searchParams?: SearchParams }) {
  const sp = (await searchParams) ?? {};
  const { ctx, db } = await requireCtx();
  if (ctx.role !== "tenant_admin") {
    return <Shell title="Integrations"><Empty title="Only a tenant admin can manage integrations">API keys and webhooks give access to your data, so they are limited to admins. Ask your admin if you need one.</Empty></Shell>;
  }
  const [keys, hooks, deliveries, branches, gbp] = await Promise.all([listApiKeys(db, ctx.tenantId, ctx.branchIds), listWebhooks(db, ctx.tenantId), listWebhookDeliveries(db, ctx.tenantId), allowedBranches(db, ctx.tenantId, ctx.branchIds), gbpAccess(ctx.tenantId)]);
  const branchName = new Map(branches.map(b => [b.id, b.name]));
  const restricted = isRestricted(ctx.branchIds);
  const scopeLabel = (ids: string[]) => ids.length === 0 ? "All branches" : ids.map(id => branchName.get(id) ?? "another branch").join(", ");
  return (
    <Shell title="Integrations" flash={{ error: first(sp.error), ok: first(sp.ok) }} subtitle="Send call results to your CRM or ERP (for example AutoEd) with webhooks, or pull them with the REST API.">
      <WhatsAppSettings ctx={ctx} db={db} />
      {gbp.enabled && (
        <section aria-labelledby="gbp" className={`${card} mb-8 flex flex-wrap items-center justify-between gap-3`}>
          <div><h2 id="gbp" className="text-lg font-medium">Google Business Profile</h2><p className="text-sm text-slate-600">Connect your Google listings so your agent can draft review replies and posts for approval.</p></div>
          <a className={btnGhost} href="/settings/integrations/google">Set up Google Business Profile</a>
        </section>)}
      <section aria-labelledby="wh" className="mb-10">
        <h2 id="wh" className="mb-1 text-lg font-medium">Outgoing webhooks</h2>
        <p className="mb-3 text-sm text-slate-600">We send a signed JSON message to your address when something finishes. Each message carries an HMAC-SHA256 signature made with the signing secret.</p>
        {hooks.length === 0 ? <Empty title="No webhooks yet" /> : (
          <ul className="space-y-2">{hooks.map(h => (
            <li key={h.id} className={card}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0"><div className="break-all font-medium">{h.url}</div><div className="text-xs text-slate-500">{h.events.join(", ")} · secret ends {h.secret_hint}</div></div>
                <StatusBadge status={h.enabled ? "running" : "paused"} />
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <ActionForm action={toggleWebhookAction}><input type="hidden" name="id" value={h.id} /><input type="hidden" name="enabled" value={String(!h.enabled)} /><button className={btnGhost}>{h.enabled ? "Pause" : "Enable"}</button></ActionForm>
                <ActionForm action={rotateWebhookAction} confirm="Create a new signing secret? The current one stops working immediately."><input type="hidden" name="id" value={h.id} /><button className={btnGhost}>New signing secret</button></ActionForm>
                <ActionForm action={deleteWebhookAction} confirm="Delete this webhook?"><input type="hidden" name="id" value={h.id} /><button className={btnDanger}>Delete</button></ActionForm>
              </div>
            </li>))}</ul>)}
        <ActionForm action={createWebhookAction} className={`${card} mt-4`}>
          <h3 className="mb-2 font-medium">Add a webhook</h3>
          <label className={label} htmlFor="url">Address (must start with https://)</label>
          <input id="url" name="url" type="url" required className={input} placeholder="https://example.com/hooks/botbricks" />
          <fieldset className="mt-3"><legend className={label}>Send me</legend>
            {WEBHOOK_EVENTS.map((e, i) => <label key={e.value} className="mr-4 inline-flex items-center gap-2 text-sm"><input type="checkbox" name="events" value={e.value} defaultChecked={i === 0} />{e.label}</label>)}</fieldset>
          <button className={`${btn} mt-3`}>Add webhook</button>
          <p className="mt-2 text-xs text-slate-500">The signing secret is created for you and shown once after you add the webhook.</p>
        </ActionForm>
        <h3 className="mb-2 mt-6 font-medium">Delivery log</h3>
        {deliveries.length === 0 ? <p className="text-sm text-slate-500">Nothing sent yet. Failed deliveries are retried automatically (1 min, 5 min, 30 min, 2 h, 6 h, 24 h).</p> : (
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white"><table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-600"><tr><th className="p-3">When</th><th className="p-3">Event</th><th className="p-3">Address</th><th className="p-3">Result</th></tr></thead>
            <tbody>{deliveries.map(d => (
              <tr key={d.id} className="border-t border-slate-100">
                <td className="p-3 text-slate-600">{istDateTime(d.created_at)}</td><td className="p-3">{d.event}</td><td className="max-w-xs break-all p-3 text-xs">{d.url}</td>
                <td className="p-3">{d.status === "delivered" ? "Delivered" : d.status === "failed" ? `Gave up after ${d.attempts} tries` : `Retrying (try ${d.attempts})`}{d.last_error && d.status !== "delivered" ? <div className="text-xs text-slate-500">{d.last_error}</div> : null}</td>
              </tr>))}</tbody></table></div>)}
      </section>

      <section aria-labelledby="keys">
        <h2 id="keys" className="mb-1 text-lg font-medium">REST API keys</h2>
        <p className="mb-3 text-sm text-slate-600">Send a key as <code>Authorization: Bearer &lt;key&gt;</code>. Keys can read this business&apos;s data only. We store a one-way fingerprint, so a lost key cannot be recovered; create a new one instead.</p>
        {keys.length === 0 ? <Empty title="No API keys yet" /> : (
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white"><table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-600"><tr><th className="p-3">Name</th><th className="p-3">Key</th><th className="p-3">Branches</th><th className="p-3">Created</th><th className="p-3">Status</th><th className="p-3" /></tr></thead>
            <tbody>{keys.map(k => (
              <tr key={k.id} className="border-t border-slate-100">
                <td className="p-3">{k.name}</td><td className="p-3 font-mono text-xs">{k.prefix}…</td><td className="p-3 text-slate-600">{scopeLabel(k.branch_ids)}</td><td className="p-3 text-slate-600">{istDateTime(k.created_at)}</td>
                <td className="p-3">{k.revoked_at ? <StatusBadge status="stopped" /> : <StatusBadge status="running" />}</td>
                <td className="p-3 text-right">{!k.revoked_at && <ActionForm action={revokeApiKeyAction} confirm="Revoke this key? Anything using it will stop working immediately."><input type="hidden" name="id" value={k.id} /><button className="text-red-700 hover:underline">Revoke</button></ActionForm>}</td>
              </tr>))}</tbody></table></div>)}
        <ActionForm action={createApiKeyAction} className={`${card} mt-4`}>
          <h3 className="mb-2 font-medium">Create an API key</h3>
          <label className={label} htmlFor="kn">Name</label><input id="kn" name="name" required maxLength={80} className={input} placeholder="e.g. AutoEd sync" />
          {branches.length > 0 && (
            <fieldset className="mt-3"><legend className={label}>Branches this key can see</legend>
              <p className="mb-1 text-xs text-slate-500">{restricted ? "Leave all unticked to cover every branch you have access to." : "Leave all unticked for every branch."} The key only reads and creates data in these branches.</p>
              {branches.map(b => <label key={b.id} className="mr-4 inline-flex items-center gap-2 text-sm"><input type="checkbox" name="branchIds" value={b.id} />{b.name}</label>)}
            </fieldset>)}
          <button className={`${btn} mt-3`}>Create key</button>
        </ActionForm>
      </section>
    </Shell>
  );
}
