import { createHmac, timingSafeEqual } from "node:crypto";

const safeEq = (x: string, y: string) => { const a = Buffer.from(x), b = Buffer.from(y); return a.length === b.length && timingSafeEqual(a, b); };

/** Vercel Cron sends `Authorization: Bearer $CRON_SECRET`. Without CRON_SECRET configured every call is refused. */
export function cronAuthorized(req: Request, secret = process.env.CRON_SECRET): boolean {
  if (!secret) return false;
  return safeEq(req.headers.get("authorization") ?? "", `Bearer ${secret}`);
}

export const webhookSecret = () => process.env.WEBHOOK_SIGNING_SECRET || "";
export const json = (body: unknown, status = 200, headers?: Record<string, string>) => Response.json(body, { status, headers });
export const headerMap = (req: Request): Record<string, string> => Object.fromEntries(req.headers.entries());

/** Token for the Sarvam inbound webhook URL (`?s=`): HMAC of a fixed label with WEBHOOK_SIGNING_SECRET. */
export const inboundToken = (secret: string) => createHmac("sha256", secret).update("inbound:sarvam").digest("base64url");
export const inboundTokenValid = (secret: string, presented: string) => safeEq(presented, inboundToken(secret));
