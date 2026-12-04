import { describe, it, expect } from "vitest";
import {
  GbpApiError, GoogleGbpProvider, MockGbpProvider, MOCK_ACCOUNT, buildLocalPost, locationsUrl, parseReview, replyUrl, reviewsUrl, starRatingToNumber, wallClock, accountsUrl, localPostsUrl,
} from "../src";

type Call = { url: string; init: any };
function fakeFetch(responses: (Response | ((c: Call) => Response))[]) {
  const calls: Call[] = [];
  const f = (async (url: any, init: any) => { const c = { url: String(url), init }; calls.push(c); const r = responses.shift(); if (!r) throw new Error("unexpected fetch"); return typeof r === "function" ? r(c) : r; }) as typeof fetch;
  return { f, calls };
}
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });

describe("request building", () => {
  it("builds the official v4 / v1 URLs", () => {
    expect(accountsUrl()).toBe("https://mybusinessaccountmanagement.googleapis.com/v1/accounts?pageSize=20");
    expect(locationsUrl("accounts/123")).toBe("https://mybusinessbusinessinformation.googleapis.com/v1/accounts/123/locations?readMask=name%2Ctitle%2CstorefrontAddress&pageSize=100");
    const u = new URL(reviewsUrl("accounts/123", "locations/456", { pageToken: "tok", pageSize: 500 }));
    expect(u.origin + u.pathname).toBe("https://mybusiness.googleapis.com/v4/accounts/123/locations/456/reviews");
    expect(u.searchParams.get("pageSize")).toBe("50");          // Google maximum
    expect(u.searchParams.get("orderBy")).toBe("updateTime desc");
    expect(u.searchParams.get("pageToken")).toBe("tok");
    expect(replyUrl("accounts/1/locations/2/reviews/abc_DEF-9")).toBe("https://mybusiness.googleapis.com/v4/accounts/1/locations/2/reviews/abc_DEF-9/reply");
    expect(localPostsUrl("accounts/1", "locations/2")).toBe("https://mybusiness.googleapis.com/v4/accounts/1/locations/2/localPosts");
  });
  it("refuses resource names that could alter the URL", () => {
    expect(() => replyUrl("accounts/1/locations/2/reviews/../../x")).toThrow(GbpApiError);
    expect(() => reviewsUrl("accounts/1?x=1", "locations/2")).toThrow(GbpApiError);
    expect(() => locationsUrl("https://evil.example/accounts/1")).toThrow(GbpApiError);
  });
  it("builds event / offer posts with IST wall-clock schedule", () => {
    const start = new Date("2026-12-10T04:30:00Z"), end = new Date("2026-12-10T12:30:00Z");   // 10:00 - 18:00 IST
    expect(wallClock(start)).toEqual({ date: { year: 2026, month: 12, day: 10 }, time: { hours: 10, minutes: 0, seconds: 0, nanos: 0 } });
    const body = buildLocalPost({ topicType: "OFFER", summary: "10% off", event: { title: "Winter offer", start, end }, offer: { couponCode: "WIN10", termsConditions: "T&C" }, callToAction: { actionType: "LEARN_MORE", url: "https://x.example/o" } });
    expect(body).toEqual({ languageCode: "en", summary: "10% off", topicType: "OFFER", callToAction: { actionType: "LEARN_MORE", url: "https://x.example/o" },
      event: { title: "Winter offer", schedule: { startDate: { year: 2026, month: 12, day: 10 }, startTime: { hours: 10, minutes: 0, seconds: 0, nanos: 0 }, endDate: { year: 2026, month: 12, day: 10 }, endTime: { hours: 18, minutes: 0, seconds: 0, nanos: 0 } } },
      offer: { couponCode: "WIN10", termsConditions: "T&C" } });
    expect(buildLocalPost({ topicType: "STANDARD", summary: "Hi", callToAction: { actionType: "CALL", url: "https://ignored" } })).toEqual({ languageCode: "en", summary: "Hi", topicType: "STANDARD", callToAction: { actionType: "CALL" } });
    expect(() => buildLocalPost({ topicType: "EVENT", summary: "x" })).toThrow(/title, start and end/);
  });
});

describe("response parsing", () => {
  it("parses reviews incl. star enum, anonymous reviewer, missing comment and existing reply", () => {
    expect(starRatingToNumber("FOUR")).toBe(4); expect(starRatingToNumber("STAR_RATING_UNSPECIFIED")).toBeNull();
    const r = parseReview({ name: "accounts/1/locations/2/reviews/r9", reviewId: "r9", reviewer: { displayName: "Asha K", isAnonymous: false }, starRating: "TWO", comment: "Late bus",
      createTime: "2026-12-01T10:00:00Z", updateTime: "2026-12-01T11:00:00Z", reviewReply: { comment: "Sorry!", updateTime: "2026-12-02T00:00:00Z" } });
    expect(r).toEqual({ name: "accounts/1/locations/2/reviews/r9", reviewId: "r9", rating: 2, comment: "Late bus", authorName: "Asha K", isAnonymous: false,
      createTime: "2026-12-01T10:00:00Z", updateTime: "2026-12-01T11:00:00Z", reply: { comment: "Sorry!", updateTime: "2026-12-02T00:00:00Z" } });
    const a = parseReview({ name: "accounts/1/locations/2/reviews/r10", reviewer: { displayName: "x", isAnonymous: true }, starRating: "FIVE" });
    expect(a).toMatchObject({ reviewId: "r10", rating: 5, comment: "", authorName: "A Google user", reply: undefined });
  });
});

describe("GoogleGbpProvider (mocked fetch)", () => {
  it("lists reviews with the bearer token and follows the page token contract", async () => {
    const { f, calls } = fakeFetch([json({ reviews: [{ name: "accounts/1/locations/2/reviews/a", starRating: "FIVE", reviewer: { displayName: "Ravi" } }], nextPageToken: "n2", averageRating: 5, totalReviewCount: 1 })]);
    const p = new GoogleGbpProvider({ fetch: f, accessToken: async () => "tok-1" });
    const out = await p.listReviews("accounts/1", "locations/2");
    expect(out.nextPageToken).toBe("n2"); expect(out.reviews[0]).toMatchObject({ rating: 5, authorName: "Ravi" });
    expect(calls[0]!.init.method).toBe("GET"); expect(calls[0]!.init.headers.authorization).toBe("Bearer tok-1"); expect(calls[0]!.init.redirect).toBe("error");
  });
  it("updateReply sends PUT {comment} to /reply", async () => {
    const { f, calls } = fakeFetch([json({ comment: "Thanks!", updateTime: "2026-12-04T00:00:00Z" })]);
    const p = new GoogleGbpProvider({ fetch: f, accessToken: async () => "t" });
    expect(await p.updateReply("accounts/1/locations/2/reviews/a", "Thanks!")).toEqual({ comment: "Thanks!", updateTime: "2026-12-04T00:00:00Z" });
    expect(calls[0]!.url).toBe("https://mybusiness.googleapis.com/v4/accounts/1/locations/2/reviews/a/reply");
    expect(calls[0]!.init.method).toBe("PUT"); expect(JSON.parse(calls[0]!.init.body)).toEqual({ comment: "Thanks!" });
    expect(calls[0]!.init.headers["content-type"]).toBe("application/json");
  });
  it("on 401 asks for a fresh token once and retries", async () => {
    const { f, calls } = fakeFetch([json({ error: { message: "expired" } }, 401), json({ accounts: [{ name: "accounts/9", accountName: "Shop" }] })]);
    const forced: boolean[] = [];
    const p = new GoogleGbpProvider({ fetch: f, accessToken: async force => { forced.push(!!force); return force ? "fresh" : "stale"; } });
    expect(await p.listAccounts()).toEqual([{ name: "accounts/9", displayName: "Shop" }]);
    expect(forced).toEqual([false, true]); expect(calls[1]!.init.headers.authorization).toBe("Bearer fresh");
  });
  it("maps Google errors to GbpApiError with status and message", async () => {
    const { f } = fakeFetch([json({ error: { code: 403, message: "The caller does not have permission", status: "PERMISSION_DENIED" } }, 403)]);
    const p = new GoogleGbpProvider({ fetch: f, accessToken: async () => "t" });
    await expect(p.createPost("accounts/1", "locations/2", { topicType: "STANDARD", summary: "x" })).rejects.toMatchObject({ name: "GbpApiError", status: 403, code: "PERMISSION_DENIED", message: "Google API: The caller does not have permission" });
  });
  it("lists locations across pages with readMask and formats the address", async () => {
    const { f, calls } = fakeFetch([json({ locations: [{ name: "locations/1", title: "A", storefrontAddress: { addressLines: ["1 Rd"], locality: "Hyderabad", postalCode: "500001" } }], nextPageToken: "p2" }), json({ locations: [{ name: "locations/2", title: "B" }] })]);
    const p = new GoogleGbpProvider({ fetch: f, accessToken: async () => "t" });
    expect(await p.listLocations("accounts/7")).toEqual([{ accountName: "accounts/7", name: "locations/1", title: "A", address: "1 Rd, Hyderabad, 500001" }, { accountName: "accounts/7", name: "locations/2", title: "B", address: undefined }]);
    expect(new URL(calls[1]!.url).searchParams.get("pageToken")).toBe("p2");
  });
});

describe("mock provider", () => {
  it("has sample locations and reviews and remembers replies", async () => {
    const m = new MockGbpProvider(() => new Date("2026-12-04T06:00:00Z"));
    const [acct] = await m.listAccounts();
    expect(acct!.name).toBe(MOCK_ACCOUNT);
    const locs = await m.listLocations(MOCK_ACCOUNT);
    expect(locs).toHaveLength(2);
    const { reviews } = await m.listReviews(MOCK_ACCOUNT, locs[0]!.name);
    expect(reviews.length).toBeGreaterThanOrEqual(6);
    expect(new Set(reviews.map(r => r.rating))).toEqual(new Set([1, 2, 3, 4, 5]));
    expect(reviews.some(r => r.reply)).toBe(true);
    const target = reviews.find(r => !r.reply)!;
    await m.updateReply(target.name, "Thank you!");
    expect((await m.listReviews(MOCK_ACCOUNT, locs[0]!.name)).reviews.find(r => r.name === target.name)!.reply!.comment).toBe("Thank you!");
    expect((await m.createPost(MOCK_ACCOUNT, locs[0]!.name, { topicType: "STANDARD", summary: "Hello" })).state).toBe("LIVE");
  });
});
