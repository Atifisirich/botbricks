"use server";
import { approvePost, approveReply, cancelPost, createPost, editDraft, regenerateDraft, skipReview, updatePost, type PostTopic } from "@botbricks/gbp";
import { guarded, requireCtx } from "@/lib/campaigns/action";
import { UserError } from "@/lib/campaigns/common";
import { friendly, gbpAccess, gbpDeps, toGbpCtx } from "@/lib/gbp";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
/** Only same-app GBP pages are valid return targets (no open redirect). */
const backOf = (f: FormData, dflt: string) => { const b = str(f, "back"); return /^\/gbp\/(reviews|posts)(\?[\w=&%.\-+]*)?$/.test(b) ? b : dflt; };
/** `datetime-local` values are India wall-clock time. */
function parseIst(v: string): Date | null {
  if (!v) return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) throw new UserError("That date and time is not valid.");
  return new Date(`${v}:00+05:30`);
}

async function gctx() {
  const { ctx, db } = await requireCtx();
  if (!(await gbpAccess(ctx.tenantId)).ok) throw new UserError("Google Business Profile agents are not enabled for your business.");
  return { ctx: toGbpCtx(ctx), db };
}
const run = (f: FormData, dflt: string, fn: (g: Awaited<ReturnType<typeof gctx>>) => Promise<string>) =>
  guarded(backOf(f, dflt), () => friendly(async () => ({ ok: await fn(await gctx()) })));

// ---------- reviews ----------
export async function approveReplyAction(f: FormData) {
  return run(f, "/gbp/reviews", async ({ ctx, db }) => { await approveReply(db, ctx, str(f, "id"), str(f, "reply"), gbpDeps()); return "Reply published on Google."; });
}
export async function saveDraftAction(f: FormData) {
  return run(f, "/gbp/reviews", async ({ ctx, db }) => { await editDraft(db, ctx, str(f, "id"), str(f, "reply")); return "Draft saved."; });
}
export async function regenerateDraftAction(f: FormData) {
  return run(f, "/gbp/reviews", async ({ ctx, db }) => { await regenerateDraft(db, ctx, str(f, "id"), gbpDeps()); return "New draft written."; });
}
export async function skipReviewAction(f: FormData) {
  return run(f, "/gbp/reviews", async ({ ctx, db }) => { await skipReview(db, ctx, str(f, "id"), gbpDeps()); return "Marked as not needing a reply."; });
}

// ---------- posts ----------
function postFields(f: FormData) {
  return { topicType: (str(f, "topicType") || "STANDARD") as PostTopic, summary: str(f, "summary"), eventTitle: str(f, "eventTitle"),
    offerCoupon: str(f, "offerCoupon"), offerTerms: str(f, "offerTerms"), offerUrl: str(f, "offerUrl"), ctaType: str(f, "ctaType"), ctaUrl: str(f, "ctaUrl") };
}
export async function createPostAction(f: FormData) {
  return run(f, "/gbp/posts", async ({ ctx, db }) => {
    await createPost(db, ctx, { ...postFields(f), locationId: str(f, "locationId"), brief: str(f, "brief"), eventStart: parseIst(str(f, "eventStart")), eventEnd: parseIst(str(f, "eventEnd")) }, gbpDeps());
    return "Draft post created. Review it and approve to publish.";
  });
}
export async function updatePostAction(f: FormData) {
  return run(f, "/gbp/posts", async ({ ctx, db }) => {
    await updatePost(db, ctx, str(f, "id"), { ...postFields(f), eventStart: parseIst(str(f, "eventStart")), eventEnd: parseIst(str(f, "eventEnd")) });
    return "Post saved.";
  });
}
export async function approvePostAction(f: FormData) {
  return run(f, "/gbp/posts", async ({ ctx, db }) => {
    // The approve button sits in the edit form: save what is on screen first (audited as an edit), then approve exactly that.
    if (f.has("summary")) await updatePost(db, ctx, str(f, "id"), { ...postFields(f), eventStart: parseIst(str(f, "eventStart")), eventEnd: parseIst(str(f, "eventEnd")) });
    const r = await approvePost(db, ctx, str(f, "id"), parseIst(str(f, "publishAt")), gbpDeps());
    return r === "published" ? "Post published on Google." : "Post approved and scheduled.";
  });
}
export async function cancelPostAction(f: FormData) {
  return run(f, "/gbp/posts", async ({ ctx, db }) => { await cancelPost(db, ctx, str(f, "id")); return "Post cancelled."; });
}
