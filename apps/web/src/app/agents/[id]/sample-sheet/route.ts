import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { getAgent } from "@/lib/agents/store";
import { columnVarsIn } from "@/lib/agents/constants";
import { toCsv } from "@/lib/results/pivot";

export const dynamic = "force-dynamic";

/** An empty contact sheet with the columns this agent needs, plus one example row. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const [{ id }, s] = await Promise.all([params, getSession()]);
  const agent = await getAgent(s.tenantId, id, s.branchIds);
  if (!agent) return NextResponse.json({ error: "We could not find that agent." }, { status: 404 });
  const c = agent.config;
  const details = c.details ?? [];
  const used = columnVarsIn(c.openingLine, c.instructions, c.overview ?? "", c.style ?? "", c.rules ?? "").filter(k => !details.some(d => d.key === k));
  const header = ["Name", "Phone", ...details.map(d => d.label), ...used.map(k => k.replaceAll("_", " "))];
  const row = ["Example Parent", "9876543210", ...details.map(d => d.example), ...used.map(() => "")];
  const file = `${agent.name.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "agent"}-contacts.csv`;
  return new NextResponse(toCsv({ header, body: [row] }), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${file}"`, "Cache-Control": "no-store" } });
}
