import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/** https only, and never an address that points inside a network (static check used when a webhook is saved; delivery re-checks DNS). */
export function validateWebhookUrl(raw: string): string | null {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return "Enter a full web address, e.g. https://example.com/hooks/botbricks."; }
  if (u.protocol !== "https:") return "Webhook addresses must start with https://.";
  if (u.username || u.password) return "Do not put a username or password in the address.";
  const h = u.hostname.toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || !h.includes(".") && !h.includes(":")) return "That address points to a private network. Use a public address.";
  if (/^\[/.test(h) || h.includes(":")) return "IP addresses are not allowed; use a domain name.";
  const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 10 || a === 127 || a === 0 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return "That address points to a private network. Use a public address.";
  }
  return null;
}

/** True only for globally routable unicast addresses (IPv4 and IPv6). */
export function isPublicIp(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b, c] = ip.split(".").map(Number) as [number, number, number];
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)))) return false;
    if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return false;
    if (a === 203 && b === 0 && c === 113) return false;
    return true;
  }
  if (v === 6) {
    const s = ip.toLowerCase();
    const mapped = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/); if (mapped) return isPublicIp(mapped[1]!);
    if (s === "::" || s === "::1") return false;
    if (/^f[cd]/.test(s) || /^fe[89ab]/.test(s) || s.startsWith("ff") || s.startsWith("2001:db8") || s.startsWith("64:ff9b")) return false;
    return true;
  }
  return false;
}

export type HostResolver = (hostname: string) => Promise<string[]>;
export const dnsResolve: HostResolver = async (h) => (await lookup(h, { all: true, verbatim: true })).map(r => r.address);

/** Delivery-time guard: static validation plus every resolved address must be public. Returns an error message or null. */
export async function checkDeliveryTarget(url: string, resolve: HostResolver = dnsResolve): Promise<string | null> {
  const bad = validateWebhookUrl(url); if (bad) return bad;
  const host = new URL(url).hostname;
  let addrs: string[];
  try { addrs = await resolve(host); } catch { return "The address could not be resolved."; }
  if (!addrs.length) return "The address could not be resolved.";
  if (addrs.some(a => !isPublicIp(a))) return "That address resolves to a private network.";
  return null;
}
