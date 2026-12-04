/** Provider-neutral shapes for Google Business Profile. The Google adapter and the mock both produce these. */
export interface GbpAccount { name: string; displayName: string }
export interface GbpLocation { accountName: string; name: string; title: string; address?: string }
export interface GbpReply { comment: string; updateTime?: string }
export interface GbpReview {
  /** Full resource name: accounts/{a}/locations/{l}/reviews/{r} */
  name: string; reviewId: string; rating: number | null; comment: string; authorName: string; isAnonymous: boolean;
  createTime: string | null; updateTime: string | null; reply?: GbpReply;
}
export type PostTopic = "STANDARD" | "EVENT" | "OFFER";
export type CtaType = "BOOK" | "ORDER" | "SHOP" | "LEARN_MORE" | "SIGN_UP" | "CALL";
export interface GbpPostInput {
  topicType: PostTopic; summary: string; languageCode?: string;
  callToAction?: { actionType: CtaType; url?: string };
  /** Required for EVENT and OFFER. Times are instants; they are sent to Google as wall-clock time in `timeZone` (default Asia/Kolkata). */
  event?: { title: string; start: Date; end: Date };
  offer?: { couponCode?: string; redeemOnlineUrl?: string; termsConditions?: string };
}
export interface GbpPostResult { name: string; state?: string; searchUrl?: string }

export interface GbpProvider {
  readonly provider: "google" | "mock";
  listAccounts(): Promise<GbpAccount[]>;
  listLocations(accountName: string): Promise<GbpLocation[]>;
  listReviews(accountName: string, locationName: string, opts?: { pageToken?: string; pageSize?: number }): Promise<{ reviews: GbpReview[]; nextPageToken?: string }>;
  updateReply(reviewName: string, comment: string): Promise<GbpReply>;
  createPost(accountName: string, locationName: string, post: GbpPostInput): Promise<GbpPostResult>;
}

export class GbpApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message); this.name = "GbpApiError"; }
}
/** The refresh token was revoked or expired (Google `invalid_grant`): the tenant must reconnect. */
export class GbpAuthRevokedError extends Error { constructor(m = "Google access was revoked. Reconnect Google Business Profile.") { super(m); this.name = "GbpAuthRevokedError"; } }

export type Role = "tenant_admin" | "agent_manager" | "viewer";
/** Tenant scope, always built from the session on the server (never from request input). */
export interface GbpCtx { tenantId: string; userId: string; role: Role; branchIds?: readonly string[]; readOnly?: boolean }

/** Event names emitted for webhooks / AI Workflows. */
export const GBP_EVENTS = { reviewReceived: "gbp.review.received", postPublished: "gbp.post.published", conversationCompleted: "conversation.completed" } as const;
/** Where events go. @botbricks/jobs provides the real sink (durable webhook_deliveries); tests pass a recorder. */
export interface GbpEventSink {
  reviewReceived(tenantId: string, conversationId: string, data: Record<string, unknown>): Promise<unknown>;
  conversationCompleted(tenantId: string, conversationId: string): Promise<unknown>;
  postPublished(tenantId: string, postId: string, data: Record<string, unknown>): Promise<unknown>;
}
export const NOOP_EVENTS: GbpEventSink = { reviewReceived: async () => 0, conversationCompleted: async () => 0, postPublished: async () => 0 };
