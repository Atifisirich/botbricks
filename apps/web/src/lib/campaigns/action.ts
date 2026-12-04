import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { pool } from "@/lib/db";
import { userMessage, type Ctx, type Db } from "./common";

/** Tenant scope for pages and actions. Taken ONLY from the session, never from request input. */
export async function requireCtx(): Promise<{ ctx: Ctx; db: Db }> {
  const s = await getSession();
  return { ctx: { tenantId: s.tenantId, userId: s.userId, role: s.role, branchIds: s.branchIds, readOnly: s.tenantStatus === "expired" || !s.hasTenant }, db: pool };
}

const withParam = (url: string, k: string, v: string) => url + (url.includes("?") ? "&" : "?") + `${k}=${encodeURIComponent(v)}`;

/**
 * Run a server action body and redirect: to the URL it returns on success (optionally with a green message),
 * or back to `back` with a plain-English error. Unexpected errors are logged and shown generically.
 */
export async function guarded(back: string, fn: () => Promise<{ to?: string; ok?: string } | void>): Promise<never> {
  let target: string;
  try {
    const r = (await fn()) ?? {};
    target = r.ok ? withParam(r.to ?? back, "ok", r.ok) : (r.to ?? back);
  } catch (e) {
    if (!(e instanceof Error && e.name === "UserError")) console.error("action failed", e);
    target = withParam(back, "error", userMessage(e));
  }
  redirect(target);
}
