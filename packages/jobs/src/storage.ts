/**
 * Recording storage. `conversations.recording_path` is either an http(s) URL (provider-hosted: passed through) or an object path in a
 * private Supabase Storage bucket (signed on demand). Supabase is used only when SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are set.
 * Endpoints follow the Supabase Storage REST API (POST /object/sign/{bucket}/{path}, DELETE /object/{bucket}); not exercised against a live project here.
 */
export interface StorageEnv { url: string; serviceKey: string; bucket: string; fetchImpl?: typeof fetch }
export function storageEnv(e: Record<string, string | undefined> = process.env): StorageEnv | null {
  const url = (e.SUPABASE_URL || "").replace(/\/$/, ""), serviceKey = e.SUPABASE_SERVICE_ROLE_KEY || "";
  return url && serviceKey ? { url, serviceKey, bucket: e.RECORDINGS_BUCKET || "recordings" } : null;
}
export const isHttpUrl = (p: string) => /^https?:\/\//i.test(p);
const encPath = (p: string) => p.split("/").map(encodeURIComponent).join("/");

/** A URL the browser can play, or null. Short-lived signed URL for storage objects; http(s) values pass through unchanged. */
export async function resolveRecordingUrl(path: string | null, env: StorageEnv | null = storageEnv(), expiresInSec = 300): Promise<string | null> {
  if (!path) return null;
  if (isHttpUrl(path)) return path;
  if (!env || path.includes("..")) return null;
  const f = env.fetchImpl ?? fetch;
  const res = await f(`${env.url}/storage/v1/object/sign/${encodeURIComponent(env.bucket)}/${encPath(path)}`, {
    method: "POST", headers: { authorization: `Bearer ${env.serviceKey}`, apikey: env.serviceKey, "content-type": "application/json" }, body: JSON.stringify({ expiresIn: expiresInSec }) }).catch(() => null);
  if (!res || !res.ok) return null;
  const j = (await res.json().catch(() => ({}))) as { signedURL?: string; signedUrl?: string };
  const s = j.signedURL ?? j.signedUrl; if (!s) return null;
  return isHttpUrl(s) ? s : `${env.url}/storage/v1${s.startsWith("/") ? "" : "/"}${s}`;
}

/** Best-effort delete of stored objects (retention purge). http(s) values are provider-hosted and not ours to delete. */
export async function deleteStoredRecordings(paths: string[], env: StorageEnv | null = storageEnv()): Promise<number> {
  const mine = paths.filter(p => p && !isHttpUrl(p) && !p.includes(".."));
  if (!env || !mine.length) return 0;
  const f = env.fetchImpl ?? fetch;
  const res = await f(`${env.url}/storage/v1/object/${encodeURIComponent(env.bucket)}`, {
    method: "DELETE", headers: { authorization: `Bearer ${env.serviceKey}`, apikey: env.serviceKey, "content-type": "application/json" }, body: JSON.stringify({ prefixes: mine }) }).catch(() => null);
  return res?.ok ? mine.length : 0;
}
