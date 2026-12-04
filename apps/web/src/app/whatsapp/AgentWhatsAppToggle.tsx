import Link from "next/link";
import { pool } from "@/lib/db";
import { getConnection, isAgentEnabled, whatsappAvailable } from "@/lib/whatsapp";
import { setAgentWhatsAppAction } from "./actions";

/** Agent page section: switch this agent on/off for WhatsApp. Renders nothing unless WhatsApp is available to the tenant. */
export default async function AgentWhatsAppToggle({ tenantId, agentId, readOnly }: { tenantId: string; agentId: string; readOnly: boolean }) {
  if (!(await whatsappAvailable(pool, tenantId))) return null;
  const [on, conn] = await Promise.all([isAgentEnabled(pool, tenantId, agentId), getConnection(pool, tenantId)]);
  const answersNumber = conn?.agentId === agentId;
  return (
    <section aria-labelledby="wa-agent" className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="wa-agent" className="text-lg font-medium">WhatsApp</h2>
          <p className="mt-1 text-sm text-slate-600">
            {on ? "This agent can chat on WhatsApp with the same instructions, knowledge, fields and outcomes as on calls. Its first message always says it is an automated assistant." : "Switch on to use this agent for WhatsApp chats and WhatsApp campaigns."}
            {answersNumber && <> It answers {conn!.displayNumber}.</>} <Link href="/whatsapp" className="text-brand underline">Inbox</Link>
          </p>
        </div>
        {!readOnly && (
          <form action={setAgentWhatsAppAction}>
            <input type="hidden" name="agentId" value={agentId} /><input type="hidden" name="enabled" value={String(!on)} /><input type="hidden" name="back" value={`/agents/${agentId}`} />
            <button className={`rounded-md px-4 py-2 text-sm font-medium ${on ? "border border-slate-300 text-slate-700 hover:bg-slate-50" : "bg-green-600 text-white hover:bg-green-700"}`}>{on ? "Switch off for WhatsApp" : "Use on WhatsApp"}</button>
          </form>)}
      </div>
    </section>
  );
}
