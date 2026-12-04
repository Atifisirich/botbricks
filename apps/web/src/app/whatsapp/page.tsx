import Link from "next/link";
import { Empty, StatusBadge, btn, btnGhost, card, first, input, istDateTime, label, type SearchParams, Inr } from "@/lib/campaigns/ui";
import { requireCtx } from "@/lib/campaigns/action";
import { getConnection, getConversation, listInbox, whatsappAvailable } from "@/lib/whatsapp";
import { closeConversationAction, handBackAction, simulateInboundAction, staffReplyAction, takeOverAction } from "./actions";
import { HandoverBadge, NotAvailable, WaShell } from "./ui";

export const dynamic = "force-dynamic";

const FILTERS = [{ v: "", l: "All" }, { v: "open", l: "Open" }, { v: "human", l: "Needs a person / taken over" }];
const AUTHOR: Record<string, string> = { user: "Contact", agent: "Agent", human: "Team", system: "System" };

export default async function WhatsAppInbox({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { ctx, db } = await requireCtx();
  if (!(await whatsappAvailable(db, ctx.tenantId))) return <NotAvailable />;
  const filter = first(sp.filter) ?? "", q = first(sp.q) ?? "", selected = first(sp.c);
  const [rows, conn] = await Promise.all([listInbox(db, ctx.tenantId, ctx.branchIds, { filter, q }), getConnection(db, ctx.tenantId)]);
  const convId = selected ?? rows[0]?.id;
  const conv = convId ? await getConversation(db, ctx.tenantId, convId, ctx.branchIds) : null;
  const canWrite = ctx.role !== "viewer" && !ctx.readOnly;
  const qs = (o: Record<string, string | undefined>) => "?" + new URLSearchParams(Object.entries({ filter, q, ...o }).filter(([, v]) => v) as [string, string][]).toString();

  return (
    <WaShell title="WhatsApp Inbox" active="/whatsapp" flash={{ error: first(sp.error), ok: first(sp.ok) }}
      subtitle={conn ? <>Messages to {conn.displayNumber} are answered by <strong>{conn.agentName ?? "your agent"}</strong>. Take over any chat to reply yourself.</> : <>No number connected yet. <Link href="/settings/integrations" className="text-brand underline">Connect one in Settings → Integrations</Link>.</>}>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <section aria-label="Conversations" className="min-w-0">
          <form className="mb-3 flex gap-2" role="search">
            <input name="q" defaultValue={q} placeholder="Search name or number" aria-label="Search conversations" className={input} />
            {filter && <input type="hidden" name="filter" value={filter} />}
            <button className={btnGhost}>Search</button>
          </form>
          <div className="mb-3 flex flex-wrap gap-1 text-xs">{FILTERS.map(f => (
            <Link key={f.v} href={qs({ filter: f.v || undefined, c: undefined })} aria-current={filter === f.v ? "true" : undefined}
              className={`rounded-full border px-2.5 py-1 ${filter === f.v ? "border-brand bg-brand-50 text-brand-800" : "border-slate-300 text-slate-600 hover:bg-slate-50"}`}>{f.l}</Link>))}</div>
          {rows.length === 0 ? <Empty title="No WhatsApp conversations yet">When someone messages your number, or replies to a campaign, the chat appears here.</Empty> : (
            <ul className="divide-y divide-slate-100 overflow-hidden rounded-lg border border-slate-200 bg-white">{rows.map(r => (
              <li key={r.id}>
                <Link href={qs({ c: r.id })} aria-current={r.id === convId ? "page" : undefined} className={`block px-3 py-2.5 hover:bg-slate-50 ${r.id === convId ? "bg-brand-50" : ""}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium">{r.contact_name || r.contact_phone}</span>
                    <span className="shrink-0 text-[11px] text-slate-500">{istDateTime(r.last_at).replace(" IST", "")}</span>
                  </div>
                  <p className="truncate text-sm text-slate-600">{r.last_author === "user" ? "" : `${AUTHOR[r.last_author ?? "agent"] ?? "Agent"}: `}{r.last_text ?? "—"}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    {r.open ? <HandoverBadge state={r.handover} /> : <StatusBadge status={r.status} />}
                    {r.campaign_name && <span className="truncate text-[11px] text-slate-500">Campaign: {r.campaign_name}</span>}
                  </div>
                </Link>
              </li>))}</ul>)}
        </section>

        <section aria-label="Conversation" className="min-w-0">
          {!conv ? <Empty title="Select a conversation" /> : (
            <div className="space-y-4">
              <div className={card}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="truncate text-lg font-medium">{conv.contact_name || conv.contact_phone}</h2>
                    <p className="text-sm text-slate-600">{conv.contact_phone} · agent {conv.agent_name}{conv.campaign_name ? ` · campaign ${conv.campaign_name}` : ""}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                      {conv.open ? <HandoverBadge state={conv.handover} /> : <StatusBadge status={conv.status} />}
                      {conv.onDnc && <span className="rounded bg-red-100 px-2 py-0.5 font-medium text-red-800">Opted out (do not contact)</span>}
                      <span className="text-slate-500">{conv.windowOpen ? "Reply window open (24 h)" : "Reply window closed: templates only"}</span>
                    </div>
                  </div>
                  {canWrite && <div className="flex flex-wrap gap-2">
                    {conv.handover === "agent"
                      ? <form action={takeOverAction}><input type="hidden" name="id" value={conv.id} /><button className={btnGhost}>Take over</button></form>
                      : <form action={handBackAction}><input type="hidden" name="id" value={conv.id} /><button className={btn}>Hand back to agent</button></form>}
                    {conv.open && <form action={closeConversationAction}><input type="hidden" name="id" value={conv.id} /><button className={btnGhost}>Close chat</button></form>}
                  </div>}
                </div>
              </div>

              <ol aria-label="Messages" className="max-h-[32rem] space-y-2 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-3">
                {conv.messages.length === 0 && <li className="text-sm text-slate-500">No messages.</li>}
                {conv.messages.map(m => m.type === "wa.handover" || m.type === "wa.error" ? (
                  <li key={m.id} className="text-center text-xs text-slate-500">{m.text || "Handover changed"} · {istDateTime(m.at)}</li>
                ) : (
                  <li key={m.id} className={`flex ${m.author === "user" ? "justify-start" : "justify-end"}`}>
                    <div className={`max-w-[85%] rounded-lg px-3 py-2 text-sm shadow-sm ${m.author === "user" ? "bg-white" : m.author === "human" ? "bg-indigo-50" : m.author === "system" ? "bg-slate-100" : "bg-green-50"}`}>
                      <div className="mb-0.5 text-[11px] font-medium text-slate-500">{AUTHOR[m.author]}{m.template ? ` · template ${m.template}` : ""}</div>
                      <p className="whitespace-pre-wrap break-words">{m.text}</p>
                      <div className="mt-1 text-right text-[11px] text-slate-500">{istDateTime(m.at).replace(" IST", "")}{m.author !== "user" && m.status ? ` · ${m.status}` : ""}{m.error ? ` · ${m.error}` : ""}</div>
                    </div>
                  </li>))}
              </ol>

              {canWrite && conv.handover !== "agent" && conv.windowOpen && !conv.onDnc && (
                <form action={staffReplyAction} className={card}>
                  <input type="hidden" name="id" value={conv.id} />
                  <label htmlFor="reply" className={label}>Reply as a team member</label>
                  <textarea id="reply" name="text" required maxLength={4096} rows={3} className={input} placeholder="Type your message" />
                  <button className={`${btn} mt-2`}>Send</button>
                </form>)}
              {canWrite && conv.handover === "agent" && conv.open && <p className="text-sm text-slate-600">The agent is replying. Take over to type a message yourself.</p>}

              <div className={card}>
                <h3 className="font-medium">Answers {conv.partial ? <span className="text-xs font-normal text-slate-500">(so far; final when the chat closes)</span> : null}</h3>
                {conv.fields.length === 0 ? <p className="mt-1 text-sm text-slate-500">This agent collects no fields.</p> : (
                  <dl className="mt-2 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">{conv.fields.map(f => <div key={f.key} className="flex justify-between gap-2 border-b border-slate-100 py-1"><dt className="text-slate-600">{f.label}</dt><dd className="text-right font-medium">{f.value}</dd></div>)}</dl>)}
                {!conv.open && <p className="mt-3 text-sm text-slate-600">{conv.outcome ? <>Outcome: <strong>{conv.outcome}</strong>. </> : null}{conv.summary}{conv.chargedPaise != null ? <> · Charged <Inr paise={conv.chargedPaise} /></> : null}</p>}
              </div>
            </div>)}

          {conn?.provider === "whatsapp_mock" && canWrite && (
            <details className={`${card} mt-4`}>
              <summary className="cursor-pointer text-sm font-medium">Test mode: simulate a message from a contact</summary>
              <form action={simulateInboundAction} className="mt-3 grid gap-2 sm:grid-cols-[12rem_minmax(0,1fr)_auto] sm:items-end">
                <input type="hidden" name="back" value={`/whatsapp${conv ? `?c=${conv.id}` : ""}`} />
                <div><label htmlFor="sim-from" className={label}>From</label><input id="sim-from" name="from" defaultValue={conv?.contact_phone ?? "+919000012345"} className={input} /></div>
                <div><label htmlFor="sim-text" className={label}>Message</label><input id="sim-text" name="text" required className={input} placeholder="Hi, what are the fees?" /></div>
                <button className={btnGhost}>Receive</button>
              </form>
              <p className="mt-2 text-xs text-slate-500">Runs the real pipeline with the test provider: the agent replies, opt-out words work, idle chats close after 30 minutes on the next scheduler tick.</p>
            </details>)}
        </section>
      </div>
    </WaShell>
  );
}
