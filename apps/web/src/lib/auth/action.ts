import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { UserError, userMessage } from "./common";

export const IMPERSONATE_MAX_AGE = 2 * 60 * 60;
const withParam = (url: string, k: string, v: string) => url + (url.includes("?") ? "&" : "?") + `${k}=${encodeURIComponent(v)}`;

/** Only same-site relative paths are allowed as post-login destinations (no open redirects). */
export function safeNext(v: unknown, fallback = "/"): string {
  const s = typeof v === "string" ? v : "";
  return s.startsWith("/") && !s.startsWith("//") && !s.includes("\\") && !/[\x00-\x1f\x7f]/.test(s) ? s : fallback;
}

/**
 * Run a server action body, then redirect: to the URL it returns (optionally with a green message) or back to `back`
 * with a plain-English error. Unexpected errors are logged and shown generically.
 */
export async function guarded(back: string, fn: () => Promise<{ to?: string; ok?: string } | void>): Promise<never> {
  let target: string;
  try {
    const r = (await fn()) ?? {};
    target = r.ok ? withParam(r.to ?? back, "ok", r.ok) : (r.to ?? back);
  } catch (e) {
    if (typeof e === "object" && e !== null && String((e as { digest?: unknown }).digest ?? "").startsWith("NEXT_REDIRECT")) throw e;   // redirect() inside fn
    if (!(e instanceof UserError)) console.error("action failed", e);
    target = withParam(back, "error", userMessage(e));
  }
  redirect(target);
}

export const str = (f: FormData, k: string) => String(f.get(k) ?? "");

export async function setCookie(name: string, value: string, maxAge: number) {
  (await cookies()).set(name, value, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge });
}
export async function clearCookie(name: string) { (await cookies()).delete(name); }
