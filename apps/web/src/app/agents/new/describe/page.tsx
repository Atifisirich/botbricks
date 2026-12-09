import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { LANGUAGES } from "@/lib/agents/constants";
import DescribeForm from "./describe-form";
import { agentSlotsUsed } from "@/lib/agents/store";
import { AGENT_SLOTS } from "@botbricks/core";
import { pool } from "@/lib/db";

export const dynamic = "force-dynamic";
// Writing a draft waits on the model; give the action up to a minute.
export const maxDuration = 300;

export default async function DescribeAgent({ searchParams }: { searchParams: Promise<{ branch?: string; upload?: string }> }) {
  const sp = await searchParams, s = await getSession();
  if (!s.isTeam) redirect("/agents/request");
  if (s.role === "viewer") redirect("/agents?error=" + encodeURIComponent("Your role is read-only. Ask an admin or agent manager to create agents."));
  if (await agentSlotsUsed(pool, s.tenantId) >= AGENT_SLOTS) redirect("/agents?error=" + encodeURIComponent(`All ${AGENT_SLOTS} agent slots are in use. Remove an agent to create another.`));
  const upload = sp.upload === "1";
  return (
    <main className="mx-auto max-w-2xl p-4 sm:p-6">
      <Link href="/agents/new" className="text-sm text-brand">← New calling agent</Link>
      <h1 className="mt-2 text-2xl font-semibold">{upload ? "Build from your document" : "Describe your agent"}</h1>
      <p className="mt-1 text-sm text-slate-600">{upload ? "Upload your requirements" : "Say what the call is for"} and we write the opening line, script and the details to record. You get a draft to check and change. Nothing is called until you do it.</p>
      <DescribeForm languages={LANGUAGES.filter(l => l.code !== "ur").map(l => ({ code: l.code, label: l.label }))} branchId={sp.branch} upload={upload} />
    </main>
  );
}
