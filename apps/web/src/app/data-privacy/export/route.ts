import { pool } from "@/lib/db";
import { getSession } from "@/lib/session";
import { audit } from "@/lib/campaigns/common";
import { buildTenantExport, exportJson, exportZip } from "@/lib/compliance/export";

export const dynamic = "force-dynamic";

/** Tenant admin only. Tenant comes from the session; honours tenants.exports_enabled; every export is audit-logged. */
export async function GET(req: Request) {
  const s = await getSession();
  if (s.role !== "tenant_admin") return Response.json({ error: "Only a tenant admin can export data." }, { status: 403 });
  if (s.branchIds.length > 0) return Response.json({ error: "A full data export covers every branch, so it is only available to admins who are not limited to specific branches." }, { status: 403 });
  const t = (await pool.query("select exports_enabled from tenants where id=$1", [s.tenantId])).rows[0];
  if (!t) return Response.json({ error: "Account not found." }, { status: 404 });
  if (!t.exports_enabled) return Response.json({ error: "Exports are switched off for this account. Contact support." }, { status: 403 });
  const format = new URL(req.url).searchParams.get("format") === "json" ? "json" : "zip";
  const data = await buildTenantExport(pool, s.tenantId);
  await audit(pool, { tenantId: s.tenantId, userId: s.userId, role: s.role }, "tenant.data_export", "tenant", s.tenantId, { format, tables: Object.keys(data.tables).length });
  const day = data.exportedAt.slice(0, 10);
  const headers = { "Cache-Control": "no-store", "Content-Disposition": `attachment; filename="data-export-${day}.${format}"` };
  if (format === "json") return new Response(exportJson(data), { headers: { ...headers, "Content-Type": "application/json" } });
  return new Response(new Uint8Array(exportZip(data)), { headers: { ...headers, "Content-Type": "application/zip" } });
}
