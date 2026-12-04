import { createHash } from "node:crypto";
import { assertResource, parseReview } from "./google";
import type { GbpAccount, GbpLocation, GbpPostInput, GbpPostResult, GbpProvider, GbpReply, GbpReview } from "./types";

/**
 * Mock Business Profile: two sample listings with a fixed set of reviews (mixed ratings, languages, one already answered on Google),
 * so connect → map → sync → draft → approve → publish and posts all work locally without Google. Deterministic; replies and posts
 * are remembered per provider instance only (the database is the record of what BotBricks published).
 */
export const MOCK_ACCOUNT = "accounts/mock-1001";
const LOCS: GbpLocation[] = [
  { accountName: MOCK_ACCOUNT, name: "locations/mock-main", title: "Demo School – Main Campus", address: "1 Main Road, Hyderabad, Telangana 500001" },
  { accountName: MOCK_ACCOUNT, name: "locations/mock-city", title: "Demo School – City Branch", address: "22 Lake View, Hyderabad, Telangana 500034" },
];
type Seed = { id: string; stars: number; author: string; comment: string; daysAgo: number; reply?: string };
const SEEDS: Seed[] = [
  { id: "r1", stars: 5, author: "Priya Sharma", comment: "Wonderful teachers and a very caring environment. My daughter loves going to school every day!", daysAgo: 1 },
  { id: "r2", stars: 4, author: "Rahul Verma", comment: "Good academics and sports. The admission process could be a little faster.", daysAgo: 2 },
  { id: "r3", stars: 2, author: "Anil Kumar", comment: "School bus was late three times this month and nobody informed us. Please fix the transport communication.", daysAgo: 3 },
  { id: "r4", stars: 1, author: "S. Reddy", comment: "Fee receipt still not given after two weeks. Very disappointed with the accounts office.", daysAgo: 4 },
  { id: "r5", stars: 3, author: "Lakshmi", comment: "Teachers are good but the canteen food needs improvement.", daysAgo: 6 },
  { id: "r6", stars: 5, author: "Mohammed Irfan", comment: "बहुत अच्छा स्कूल है, शिक्षक बहुत मददगार हैं।", daysAgo: 8 },
  { id: "r7", stars: 5, author: "Kavya", comment: "", daysAgo: 10, reply: "Thank you, Kavya! We are glad you are happy with the school." },
];
const WORDS = ["", "ONE", "TWO", "THREE", "FOUR", "FIVE"];

/** Fixed anchor so review timestamps never change between syncs (a real review's updateTime only moves when it is edited). */
const ANCHOR = Date.UTC(2026, 11, 1, 5, 0, 0);

/** Raw review JSON in Google's own v4 shape (so the mock exercises the same parser as the real adapter). */
export function mockRawReviews(accountName: string, locationName: string): any[] {
  const loc = locationName.split("/")[1];
  return SEEDS.filter((_, i) => loc === "mock-main" || i % 2 === 0).map(s => {
    const t = new Date(ANCHOR - s.daysAgo * 86400000).toISOString();
    return { name: `${accountName}/${locationName}/reviews/${loc}-${s.id}`, reviewId: `${loc}-${s.id}`, reviewer: { displayName: s.author, isAnonymous: false },
      starRating: WORDS[s.stars], ...(s.comment ? { comment: s.comment } : {}), createTime: t, updateTime: t,
      ...(s.reply ? { reviewReply: { comment: s.reply, updateTime: t } } : {}) };
  });
}

export class MockGbpProvider implements GbpProvider {
  readonly provider = "mock" as const;
  readonly replies = new Map<string, GbpReply>();
  readonly posts = new Map<string, GbpPostInput & { location: string }>();
  constructor(private now: () => Date = () => new Date()) {}
  async listAccounts(): Promise<GbpAccount[]> { return [{ name: MOCK_ACCOUNT, displayName: "Demo School (mock Google account)" }]; }
  async listLocations(accountName: string): Promise<GbpLocation[]> { return accountName === MOCK_ACCOUNT ? LOCS.map(l => ({ ...l })) : []; }
  async listReviews(accountName: string, locationName: string): Promise<{ reviews: GbpReview[]; nextPageToken?: string }> {
    const reviews = mockRawReviews(accountName, locationName).map(parseReview).map(r => {
      const mine = this.replies.get(r.name);
      return mine ? { ...r, reply: mine } : r;
    });
    return { reviews };
  }
  async updateReply(reviewName: string, comment: string): Promise<GbpReply> {
    assertResource("review", reviewName);
    const r = { comment, updateTime: this.now().toISOString() };
    this.replies.set(reviewName, r);
    return r;
  }
  async createPost(accountName: string, locationName: string, post: GbpPostInput): Promise<GbpPostResult> {
    const id = createHash("sha1").update(`${locationName}:${post.summary}:${this.now().toISOString()}`).digest("hex").slice(0, 12);
    const name = `${accountName}/${locationName}/localPosts/mock-${id}`;
    this.posts.set(name, { ...post, location: locationName });
    return { name, state: "LIVE", searchUrl: `https://example.com/mock-gbp/${id}` };
  }
}
