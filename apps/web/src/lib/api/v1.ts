import { pool } from "@/lib/db";
import { UserError, isUuid } from "@/lib/campaigns/common";
import { verifyApiKey } from "@/lib/integrations";

/** Public REST API v1 helpers: API-key auth (tenant comes ONLY from the key), per-key rate limit, uniform errors and paging. */
/** `branchIds` comes only from the key itself (empty = every branch), never from the request. */
export interface ApiAuth { tenantId: string; keyId: string; branchIds: string[] }
export class ApiError extends Error { constructor(readonly status: number, readonly code: string, message: string, readonly headers?: Record<string, string>) { super(message); } }

export const apiError = (status: number, code: string, message: string, headers?: Record<string, string>) =>
  Response.json({ error: { code, message } }, { status, headers });

export const rateLimitPerMinute = () => Math.max(1, Number(process.env.API_RATE_LIMIT_PER_MIN || "120"));

/** Fixed one-minute window per key, counted in Postgres so it holds across serverless instances. */
export async function checkRateLimit(auth: ApiAuth, now = new Date()): Promise<{ ok: boolean; limit: number; remaining: number; resetSec: number }> {
  const limit = rateLimitPerMinute();
  const win = new Date(Math.floor(now.getTime() / 60000) * 60000);
  const r = await pool.query("insert into api_rate_limits(tenant_id,key_id,window_start,hits) values ($1,$2,$3,1) on conflict (key_id, window_start) do update set hits=api_rate_limits.hits+1 returning hits",
    [auth.tenantId, auth.keyId, win]);
  const hits = Number(r.rows[0].hits);
  return { ok: hits <= limit, limit, remaining: Math.max(0, limit - hits), resetSec: Math.max(1, Math.ceil((win.getTime() + 60000 - now.getTime()) / 1000)) };
}

export function bearer(req: Request): string | null {
  const m = (req.headers.get("authorization") ?? "").match(/^Bearer\s+(\S+)$/i);
  return m ? m[1]! : null;
}

/** Authenticate, rate-limit, run the handler. Everything the handler returns carries rate-limit headers. */
export async function withApi(req: Request, handler: (auth: ApiAuth, req: Request) => Promise<Response>): Promise<Response> {
  try {
    const key = bearer(req);
    if (!key) return apiError(401, "unauthorized", "Send your API key as `Authorization: Bearer <key>`.", { "www-authenticate": "Bearer" });
    const auth = await verifyApiKey(pool, key);
    if (!auth) return apiError(401, "unauthorized", "That API key is not valid or has been revoked.", { "www-authenticate": "Bearer" });
    const rl = await checkRateLimit(auth);
    const hdr = { "x-ratelimit-limit": String(rl.limit), "x-ratelimit-remaining": String(rl.remaining), "x-ratelimit-reset": String(rl.resetSec) };
    if (!rl.ok) return apiError(429, "rate_limited", `Rate limit of ${rl.limit} requests per minute exceeded.`, { ...hdr, "retry-after": String(rl.resetSec) });
    const res = await handler(auth, req);
    for (const [k, v] of Object.entries(hdr)) res.headers.set(k, v);
    return res;
  } catch (e) {
    if (e instanceof ApiError) return apiError(e.status, e.code, e.message, e.headers);
    if (e instanceof UserError) return apiError(422, "invalid_request", e.message);
    console.error("api v1 error", e);
    return apiError(500, "server_error", "Something went wrong on our side.");
  }
}

export function paging(url: URL): { limit: number; offset: number } {
  const limit = Math.min(100, Math.max(1, Math.trunc(Number(url.searchParams.get("limit") ?? "50")) || 50));
  const offset = Math.max(0, Math.trunc(Number(url.searchParams.get("offset") ?? "0")) || 0);
  return { limit, offset };
}

export function uuidParam(url: URL, name: string): string | null {
  const v = url.searchParams.get(name); if (v === null || v === "") return null;
  if (!isUuid(v)) throw new ApiError(400, "invalid_parameter", `${name} must be a UUID.`);
  return v;
}
export function dateParam(url: URL, name: string): Date | null {
  const v = url.searchParams.get(name); if (!v) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new ApiError(400, "invalid_parameter", `${name} must be an ISO 8601 date or date-time.`);
  return d;
}
export const list = (data: unknown[], p: { limit: number; offset: number }) => Response.json({ data, paging: { limit: p.limit, offset: p.offset, has_more: data.length === p.limit } });
