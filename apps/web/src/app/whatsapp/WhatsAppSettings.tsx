import Link from "next/link";
import type { ReactNode } from "react";
import { whatsappSignupConfig } from "@botbricks/channels";
import ConnectWithMeta from "./ConnectWithMeta";
import { btn, btnDanger, btnGhost, card, input, label } from "@/lib/campaigns/ui";
import type { Ctx, Db } from "@/lib/campaigns/common";
import { getConnection, listTemplates, listWhatsAppAgents, whatsappAvailable } from "@/lib/whatsapp";
import { disconnectAction, removeTokenAction, saveConnectionAction, testMessageAction } from "./actions";

/**
 * "WhatsApp" section of Settings -> Integrations (tenant admins only; rendered only when WhatsApp is available).
 * Ids go into the channels row; secrets never: the access token is optional (platform token from env otherwise), write-only and
 * kept in the admin-only whatsapp_credentials table, shown afterwards only as its last 4 characters.
 */
/** The hand-entry form stays open when it is the only way; it folds away once the Connect WhatsApp button exists. */
function ByHand({ folded, children }: { folded: boolean; children: ReactNode }) {
  return folded ? <details className="mt-3"><summary className="mb-2 cursor-pointer text-sm text-brand">Enter the details by hand, or change the agent</summary>{children}</details> : <>{children}</>;
}

export default async function WhatsAppSettings({ ctx, db }: { ctx: Ctx; db: Db }) {
  if (!(await whatsappAvailable(db, ctx.tenantId))) return null;
  const [conn, agents, templates] = await Promise.all([getConnection(db, ctx.tenantId), listWhatsAppAgents(db, ctx.tenantId), listTemplates(db, ctx.tenantId)]);
  const signup = whatsappSignupConfig();
  const approved = templates.filter(t => t.status === "APPROVED");
  const allowMock = process.env.NODE_ENV !== "production" || !!process.env.WHATSAPP_ALLOW_MOCK;
  return (
    <section id="whatsapp" aria-labelledby="wa-h" className="mb-10">
      <h2 id="wa-h" className="mb-1 text-lg font-medium">WhatsApp</h2>
      <p className="mb-3 text-sm text-slate-600">Connect your WhatsApp Business number so an agent can answer chats and send campaign templates. <Link href="/whatsapp" className="text-brand underline">Open the Inbox</Link>.</p>

      {conn && (
        <div className={`${card} mb-4`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 text-sm">
              <div className="font-medium">{conn.displayNumber} <span className="ml-1 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-normal">{conn.provider === "whatsapp_mock" ? "test provider" : "WhatsApp Cloud API"}</span></div>
              <div className="text-slate-600">Answered by {conn.agentName ?? "—"} · phone number ID {conn.phoneNumberId}{conn.wabaId ? ` · account ${conn.wabaId}` : ""}</div>
              {conn.provider === "whatsapp_cloud" && <div className="mt-1 text-xs text-slate-500">Access token: {conn.viaMeta ? "connected with Meta" : conn.hasOwnToken ? `your own (ends ${conn.tokenHint})` : conn.platformTokenSet ? "platform token" : "not set — ask BotBricks support"} · Webhook {conn.appSecretSet && conn.verifyTokenSet ? "configured" : "not configured on the platform yet"}</div>}
            </div>
            <div className="flex flex-wrap gap-2">
              {conn.hasOwnToken && !conn.viaMeta && <form action={removeTokenAction}><button className={btnGhost}>Remove saved token</button></form>}
              <form action={disconnectAction}><button className={btnDanger}>Disconnect</button></form>
            </div>
          </div>
        </div>)}

      {signup && <ConnectWithMeta appId={signup.appId} configId={signup.configId} graphVersion={signup.graphVersion} agentId={conn?.agentId ?? ""}
        agents={agents.map(a => ({ id: a.id, name: a.status !== "active" ? `${a.name} (${a.status})` : a.name }))} />}

      <ByHand folded={!!signup}>
      <form action={saveConnectionAction} className={`${card} grid gap-3 sm:grid-cols-2`}>
        <h3 className="font-medium sm:col-span-2">{conn ? "Change number settings" : "Connect a number"}</h3>
        <div><label htmlFor="wa-provider" className={label}>Provider</label>
          <select id="wa-provider" name="provider" defaultValue={conn?.provider ?? (allowMock ? "whatsapp_mock" : "whatsapp_cloud")} className={input}>
            <option value="whatsapp_cloud">WhatsApp Cloud API (Meta)</option>
            {allowMock && <option value="whatsapp_mock">Test provider (no real messages)</option>}
          </select></div>
        <div><label htmlFor="wa-agent" className={label}>Agent that answers</label>
          <select id="wa-agent" name="agentId" required defaultValue={conn?.agentId ?? ""} className={input}>
            <option value="" disabled>Choose an agent</option>
            {agents.map(a => <option key={a.id} value={a.id}>{a.name}{a.status !== "active" ? ` (${a.status})` : ""}</option>)}
          </select></div>
        <div><label htmlFor="wa-display" className={label}>WhatsApp number</label><input id="wa-display" name="displayNumber" required defaultValue={conn?.displayNumber ?? ""} className={input} placeholder="+919876543210" /></div>
        <div><label htmlFor="wa-pnid" className={label}>Phone number ID</label><input id="wa-pnid" name="phoneNumberId" required defaultValue={conn?.phoneNumberId ?? ""} className={input} placeholder="From WhatsApp Manager → API setup" /></div>
        <div><label htmlFor="wa-waba" className={label}>WhatsApp Business Account ID</label><input id="wa-waba" name="wabaId" defaultValue={conn?.wabaId ?? ""} className={input} placeholder="Needed to sync templates" /></div>
        <div><label htmlFor="wa-token" className={label}>Access token (optional)</label><input id="wa-token" name="accessToken" type="password" autoComplete="off" className={input} placeholder={conn?.hasOwnToken ? "Saved — leave empty to keep" : "Leave empty to use the platform token"} /></div>
        <p className="text-xs text-slate-500 sm:col-span-2">Only use your own token if your WhatsApp account is not shared with BotBricks. It is stored for tenant admins only, never shown again, and never exported.</p>
        <div className="sm:col-span-2"><button className={btn}>{conn ? "Save changes" : "Connect"}</button></div>
      </form>
      </ByHand>

      {conn && (
        <form action={testMessageAction} className={`${card} mt-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end`}>
          <h3 className="font-medium sm:col-span-3">Send a test message</h3>
          <div><label htmlFor="wa-to" className={label}>To</label><input id="wa-to" name="to" required className={input} placeholder="+919876543210" /></div>
          <div><label htmlFor="wa-tpl" className={label}>Approved template</label>
            <select id="wa-tpl" name="template" required className={input} defaultValue="">
              <option value="" disabled>{approved.length ? "Choose a template" : "Sync templates first"}</option>
              {approved.map(t => <option key={t.id} value={`${t.name}|${t.language}`}>{t.name} ({t.language})</option>)}
            </select></div>
          <button className={btnGhost} disabled={!approved.length}>Send test</button>
          <p className="text-xs text-slate-500 sm:col-span-3">The first message to a number must be an approved template. Replies show up in the Inbox. <Link href="/whatsapp/templates" className="text-brand underline">Manage templates</Link>.</p>
        </form>)}
    </section>
  );
}
