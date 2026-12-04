import { razorpayFromEnv, type BillingDeps, type PaymentProvider } from "@botbricks/billing";
import { pool } from "@/lib/db";
import { getSession, type Session } from "@/lib/session";

/** Server-side billing dependencies; provider is null until Razorpay keys are configured (and never a test key in production). */
export function getProvider(): PaymentProvider | null { return razorpayFromEnv(process.env); }
export function getBillingDeps(): BillingDeps | null {
  const provider = getProvider();
  return provider ? { db: pool as unknown as BillingDeps["db"], provider } : null;
}

export class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }

/** Billing actions (buy, top up, view invoices) are tenant_admin only. Tenant comes from the session, never from input. */
export async function requireBillingAdmin(): Promise<Session> {
  const s = await getSession();
  if (s.role !== "tenant_admin") throw new HttpError(403, "Only a tenant admin can manage billing.");
  return s;
}
export async function requirePlatformAdmin(): Promise<Session> {
  const s = await getSession();
  if (!s.isPlatformAdmin) throw new HttpError(403, "Super admin only.");
  return s;
}
export const errorResponse = (e: unknown) => {
  if (e instanceof HttpError) return Response.json({ error: e.message }, { status: e.status });
  console.error("billing route error:", e);
  return Response.json({ error: "Something went wrong. Please try again." }, { status: 500 });
};
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
