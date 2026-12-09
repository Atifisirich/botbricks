/**
 * Email notes about test mode. The same things always show on screen (Today for the owner, Home for a business),
 * so a failed or unconfigured mail never blocks anything.
 */
import { mailerFromEnv } from "@botbricks/jobs";
import { pool } from "@/lib/db";

async function send(to: string[], subject: string, lines: string[], path: string) {
  if (!to.length) return;
  const base = (process.env.APP_BASE_URL ?? "").replace(/\/$/, "");
  await mailerFromEnv().send({ to, subject, text: [...lines, ...(base ? ["", base + path] : [])].join("\n") });
}
const quietly = (what: Promise<void>) => what.catch(e => console.error("notification not sent", e instanceof Error ? e.message : e));
const name = async (tenantId: string) => ((await pool.query("select name from tenants where id=$1", [tenantId])).rows[0]?.name as string | undefined) ?? "A business";

export function tellOwner(tenantId: string, subject: string, lines: string[] = []) {
  return quietly((async () => {
    const to = (await pool.query("select p.email from platform_admins a join profiles p on p.user_id=a.user_id where p.email is not null")).rows.map(r => r.email as string);
    await send(to, `${await name(tenantId)}: ${subject}`, lines, "/studio");
  })());
}
export function tellBusiness(tenantId: string, subject: string, lines: string[] = [], path = "/agents") {
  return quietly((async () => {
    const to = (await pool.query("select p.email from memberships m join profiles p on p.user_id=m.user_id where m.tenant_id=$1 and m.role='tenant_admin' and p.email is not null", [tenantId])).rows.map(r => r.email as string);
    await send(to, subject, lines, path);
  })());
}
