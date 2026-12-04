import Link from "next/link";
import { decodeConfigParam, runWidgetQuery, WidgetQueryError, type WidgetResult } from "@botbricks/dashboards";
import { pool } from "@/lib/db";
import { getSession } from "@/lib/session";
import { WidgetBody } from "../WidgetView";
import { parseWidgetConfig } from "@botbricks/core";

export const dynamic = "force-dynamic";

/** Target of "see the filtered rows" in ask-your-data: re-validates the config and lists the matching calls for the session's tenant. */
export default async function Explore({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  const [{ c }, s] = await Promise.all([searchParams, getSession()]);
  const parsed = parseWidgetConfig(c ? decodeConfigParam(c) : null);
  let result: WidgetResult | null = null; let error: string | null = null;
  if (!parsed.success) error = "This link is not a valid query.";
  else try { result = await runWidgetQuery(pool, s.tenantId, { ...parsed.data, type: "recent_calls" }, { branchIds: s.branchIds }); } catch (e) { error = e instanceof WidgetQueryError ? e.message : "Could not load rows."; }
  return <main className="mx-auto max-w-6xl p-6">
    <Link href="/dashboards" className="text-sm text-brand">&larr; Dashboards</Link>
    <h1 className="mt-2 text-2xl font-semibold">{parsed.success ? parsed.data.title : "Rows"}</h1>
    {error && <p role="alert" className="mt-4 text-sm text-red-700">{error}</p>}
    {result && parsed.success && <div className="mt-4 rounded-lg border bg-white p-3"><WidgetBody config={{ ...parsed.data, type: "recent_calls" }} data={{ result }} /></div>}
  </main>;
}
