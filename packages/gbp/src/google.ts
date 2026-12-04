/**
 * Google Business Profile REST adapter (fetch only, no SDK). API surface checked Dec 2026:
 *  - Account Management API v1   GET  https://mybusinessaccountmanagement.googleapis.com/v1/accounts
 *  - Business Information API v1 GET  https://mybusinessbusinessinformation.googleapis.com/v1/{accounts/*}/locations?readMask=...
 *  - My Business API v4 reviews  GET  https://mybusiness.googleapis.com/v4/{accounts/*}/{locations/*}/reviews   (pageSize <= 50)
 *                                PUT  https://mybusiness.googleapis.com/v4/{reviewName}/reply   body ReviewReply {comment}
 *  - My Business API v4 posts    POST https://mybusiness.googleapis.com/v4/{accounts/*}/{locations/*}/localPosts  body LocalPost
 *  - Q&A API: DISCONTINUED by Google on 3 Nov 2025 (no read or write), so BotBricks does not build Q&A.
 * All calls need OAuth scope https://www.googleapis.com/auth/business.manage and Google's approval of the project for the Business Profile APIs.
 */
import { GbpApiError, type GbpAccount, type GbpLocation, type GbpPostInput, type GbpPostResult, type GbpProvider, type GbpReply, type GbpReview } from "./types";

export const GBP_HOSTS = {
  accounts: "https://mybusinessaccountmanagement.googleapis.com/v1",
  info: "https://mybusinessbusinessinformation.googleapis.com/v1",
  v4: "https://mybusiness.googleapis.com/v4",
} as const;
export const LOCATION_READ_MASK = "name,title,storefrontAddress";

const RES_ACCOUNT = /^accounts\/[A-Za-z0-9_-]+$/;
const RES_LOCATION = /^locations\/[A-Za-z0-9_-]+$/;
const RES_REVIEW = /^accounts\/[A-Za-z0-9_-]+\/locations\/[A-Za-z0-9_-]+\/reviews\/[A-Za-z0-9_-]+$/;
/** Resource names are interpolated into URLs, so they are validated strictly (no path traversal, no query injection). */
export function assertResource(kind: "account" | "location" | "review", name: string): string {
  const re = kind === "account" ? RES_ACCOUNT : kind === "location" ? RES_LOCATION : RES_REVIEW;
  if (!re.test(name)) throw new GbpApiError(`Invalid ${kind} resource name`, 400, "bad_resource");
  return name;
}

// ---------- request builders (exported for tests) ----------
export function accountsUrl(pageToken?: string): string {
  const u = new URL(`${GBP_HOSTS.accounts}/accounts`); u.searchParams.set("pageSize", "20");
  if (pageToken) u.searchParams.set("pageToken", pageToken);
  return u.toString();
}
export function locationsUrl(accountName: string, pageToken?: string): string {
  const u = new URL(`${GBP_HOSTS.info}/${assertResource("account", accountName)}/locations`);
  u.searchParams.set("readMask", LOCATION_READ_MASK); u.searchParams.set("pageSize", "100");
  if (pageToken) u.searchParams.set("pageToken", pageToken);
  return u.toString();
}
export function reviewsUrl(accountName: string, locationName: string, o: { pageToken?: string; pageSize?: number } = {}): string {
  const u = new URL(`${GBP_HOSTS.v4}/${assertResource("account", accountName)}/${assertResource("location", locationName)}/reviews`);
  u.searchParams.set("pageSize", String(Math.min(50, Math.max(1, o.pageSize ?? 50))));
  u.searchParams.set("orderBy", "updateTime desc");
  if (o.pageToken) u.searchParams.set("pageToken", o.pageToken);
  return u.toString();
}
export const replyUrl = (reviewName: string) => `${GBP_HOSTS.v4}/${assertResource("review", reviewName)}/reply`;
export const localPostsUrl = (accountName: string, locationName: string) => `${GBP_HOSTS.v4}/${assertResource("account", accountName)}/${assertResource("location", locationName)}/localPosts`;

const STARS: Record<string, number> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
export const starRatingToNumber = (s: unknown): number | null => (typeof s === "string" && STARS[s]) || null;

/** Wall-clock parts of an instant in a time zone (Google's Date / TimeOfDay objects). */
export function wallClock(d: Date, timeZone = "Asia/Kolkata") {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(d).map(x => [x.type, x.value]));
  return { date: { year: Number(p.year), month: Number(p.month), day: Number(p.day) }, time: { hours: Number(p.hour), minutes: Number(p.minute), seconds: 0, nanos: 0 } };
}

/** LocalPost body for localPosts.create. */
export function buildLocalPost(p: GbpPostInput, timeZone = "Asia/Kolkata"): Record<string, unknown> {
  const body: Record<string, unknown> = { languageCode: p.languageCode ?? "en", summary: p.summary, topicType: p.topicType };
  if (p.callToAction) body.callToAction = p.callToAction.actionType === "CALL" ? { actionType: "CALL" } : { actionType: p.callToAction.actionType, url: p.callToAction.url };
  if (p.topicType === "EVENT" || p.topicType === "OFFER") {
    if (!p.event) throw new GbpApiError(`${p.topicType} posts need a title, start and end`, 400, "bad_post");
    const s = wallClock(p.event.start, timeZone), e = wallClock(p.event.end, timeZone);
    body.event = { title: p.event.title, schedule: { startDate: s.date, startTime: s.time, endDate: e.date, endTime: e.time } };
  }
  if (p.topicType === "OFFER" && p.offer) {
    const o: Record<string, string> = {};
    if (p.offer.couponCode) o.couponCode = p.offer.couponCode;
    if (p.offer.redeemOnlineUrl) o.redeemOnlineUrl = p.offer.redeemOnlineUrl;
    if (p.offer.termsConditions) o.termsConditions = p.offer.termsConditions;
    body.offer = o;
  }
  return body;
}

// ---------- response parsers ----------
export function parseReview(raw: any): GbpReview {
  const name = String(raw?.name ?? "");
  const reply = raw?.reviewReply && typeof raw.reviewReply.comment === "string" ? { comment: raw.reviewReply.comment, updateTime: raw.reviewReply.updateTime } : undefined;
  return {
    name, reviewId: String(raw?.reviewId ?? name.split("/").pop() ?? ""), rating: starRatingToNumber(raw?.starRating),
    comment: typeof raw?.comment === "string" ? raw.comment : "",
    authorName: raw?.reviewer?.isAnonymous ? "A Google user" : String(raw?.reviewer?.displayName ?? "A Google user"),
    isAnonymous: !!raw?.reviewer?.isAnonymous, createTime: raw?.createTime ?? null, updateTime: raw?.updateTime ?? null, reply,
  };
}
export function formatAddress(a: any): string | undefined {
  if (!a) return undefined;
  const parts = [...(Array.isArray(a.addressLines) ? a.addressLines : []), a.locality, a.administrativeArea, a.postalCode].filter((x: unknown) => typeof x === "string" && x.trim());
  return parts.length ? parts.join(", ") : undefined;
}
export const parseLocation = (accountName: string, raw: any): GbpLocation => ({ accountName, name: String(raw?.name ?? ""), title: String(raw?.title ?? raw?.name ?? "Untitled listing"), address: formatAddress(raw?.storefrontAddress) });

async function errorOf(res: Response): Promise<GbpApiError> {
  let msg = `Google API returned HTTP ${res.status}`, code: string | undefined;
  try { const b = await res.json() as any; if (b?.error?.message) msg = `Google API: ${String(b.error.message).slice(0, 300)}`; code = b?.error?.status; } catch { /* non-JSON body */ }
  return new GbpApiError(msg, res.status, code);
}

export interface GoogleProviderOpts {
  /** Returns a valid access token; `force` asks for a fresh one (after a 401). */
  accessToken: (force?: boolean) => Promise<string>;
  fetch?: typeof fetch; timeoutMs?: number; timeZone?: string;
}

export class GoogleGbpProvider implements GbpProvider {
  readonly provider = "google" as const;
  constructor(private o: GoogleProviderOpts) {}

  private async call(url: string, init: { method?: string; body?: unknown } = {}): Promise<any> {
    const f = this.o.fetch ?? fetch;
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.o.accessToken(attempt > 0);
      const res = await f(url, { method: init.method ?? "GET", redirect: "error", signal: AbortSignal.timeout(this.o.timeoutMs ?? 20_000),
        headers: { authorization: `Bearer ${token}`, accept: "application/json", ...(init.body !== undefined ? { "content-type": "application/json" } : {}) },
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined });
      if (res.status === 401 && attempt === 0) continue;   // token expired early: refresh once
      if (!res.ok) throw await errorOf(res);
      const text = await res.text();
      return text ? JSON.parse(text) : {};
    }
    throw new GbpApiError("Google rejected the access token", 401, "UNAUTHENTICATED");
  }

  async listAccounts(): Promise<GbpAccount[]> {
    const out: GbpAccount[] = []; let token: string | undefined;
    for (let i = 0; i < 10; i++) {
      const b = await this.call(accountsUrl(token));
      for (const a of b.accounts ?? []) out.push({ name: String(a.name), displayName: String(a.accountName ?? a.name) });
      token = b.nextPageToken; if (!token) break;
    }
    return out;
  }
  async listLocations(accountName: string): Promise<GbpLocation[]> {
    const out: GbpLocation[] = []; let token: string | undefined;
    for (let i = 0; i < 20; i++) {
      const b = await this.call(locationsUrl(accountName, token));
      for (const l of b.locations ?? []) out.push(parseLocation(accountName, l));
      token = b.nextPageToken; if (!token) break;
    }
    return out;
  }
  async listReviews(accountName: string, locationName: string, opts: { pageToken?: string; pageSize?: number } = {}) {
    const b = await this.call(reviewsUrl(accountName, locationName, opts));
    return { reviews: (b.reviews ?? []).map(parseReview), nextPageToken: b.nextPageToken || undefined };
  }
  async updateReply(reviewName: string, comment: string): Promise<GbpReply> {
    const b = await this.call(replyUrl(reviewName), { method: "PUT", body: { comment } });
    return { comment: String(b.comment ?? comment), updateTime: b.updateTime };
  }
  async createPost(accountName: string, locationName: string, post: GbpPostInput): Promise<GbpPostResult> {
    const b = await this.call(localPostsUrl(accountName, locationName), { method: "POST", body: buildLocalPost(post, this.o.timeZone) });
    return { name: String(b.name ?? ""), state: b.state, searchUrl: b.searchUrl };
  }
}
