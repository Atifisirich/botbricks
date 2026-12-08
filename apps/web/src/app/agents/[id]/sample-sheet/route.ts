import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { getAgent } from "@/lib/agents/store";
import { calledPersonDetail, columnVarsIn } from "@/lib/agents/constants";
import { toCsv } from "@/lib/results/pivot";

export const dynamic = "force-dynamic";

/** An empty contact sheet with the columns this agent needs, plus one example row. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const [{ id }, s] = await Promise.all([params, getSession()]);
  const agent = await getAgent(s.tenantId, id, s.branchIds);
  if (!agent) return NextResponse.json({ error: "We could not find that agent." }, { status: 404 });
  const c = agent.config;
  const details = c.details ?? [];
  const script = columnVarsIn(c.openingLine, c.instructions, c.overview ?? "", c.style ?? "", c.rules ?? "");
  // When the agent already asks for the parent's (or customer's) name, that column IS the name column.
  const person = calledPersonDetail(details) ?? calledPersonDetail(script.map(key => ({ key, label: key.replaceAll("_", " "), example: "" })));
  const rest = details.filter(d => d.key !== person?.key);
  const used = script.filter(k => k !== person?.key && !details.some(d => d.key === k));
  const header = [person?.label ?? "Name", "Phone", ...rest.map(d => d.label), ...used.map(k => k.replaceAll("_", " "))];
  const row = [person?.example || "Example Parent", "9876543210", ...rest.map(d => d.example), ...used.map(() => "")];
  const file = `${agent.name.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "agent"}-contacts.csv`;
  return new NextResponse(toCsv({ header, body: [row] }), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${file}"`, "Cache-Control": "no-store" } });
}
