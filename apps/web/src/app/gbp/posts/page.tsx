import Link from "next/link";
import { canApprove, canEditDrafts, listLocations, listPosts, type PostRow } from "@botbricks/gbp";
import { Shell, Empty, btn, btnDanger, btnGhost, card, first, input, istDateTime, label, type SearchParams } from "@/lib/campaigns/ui";
import { requireCtx } from "@/lib/campaigns/action";
import { POST_STATUS_LABEL, gbpAccess } from "@/lib/gbp";
import { approvePostAction, cancelPostAction, createPostAction, updatePostAction } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Google posts" };
const TYPES = [{ v: "STANDARD", l: "Update" }, { v: "EVENT", l: "Event" }, { v: "OFFER", l: "Offer" }];
const CTAS = [{ v: "", l: "No button" }, { v: "LEARN_MORE", l: "Learn more" }, { v: "BOOK", l: "Book" }, { v: "SIGN_UP", l: "Sign up" }, { v: "ORDER", l: "Order" }, { v: "SHOP", l: "Shop" }, { v: "CALL", l: "Call now" }];
/** Instant -> value for <input type="datetime-local"> in IST. */
const istLocal = (d: Date | null) => d ? new Date(new Date(d).getTime() + 330 * 60000).toISOString().slice(0, 16) : "";

function EventFields({ p }: { p?: PostRow }) {
  return (
    <fieldset className="grid gap-2 rounded-md border border-slate-200 p-3 sm:grid-cols-3">
      <legend className="px-1 text-xs text-slate-600">For events and offers (India time)</legend>
      <label className="text-sm">Title<input name="eventTitle" maxLength={58} defaultValue={p?.event_title ?? ""} className={input} /></label>
      <label className="text-sm">Starts<input type="datetime-local" name="eventStart" defaultValue={istLocal(p?.event_start ?? null)} className={input} /></label>
      <label className="text-sm">Ends<input type="datetime-local" name="eventEnd" defaultValue={istLocal(p?.event_end ?? null)} className={input} /></label>
      <label className="text-sm">Coupon code (offers)<input name="offerCoupon" maxLength={58} defaultValue={p?.offer_coupon ?? ""} className={input} /></label>
      <label className="text-sm">Offer link (https)<input name="offerUrl" type="url" defaultValue={p?.offer_url ?? ""} className={input} /></label>
      <label className="text-sm">Terms (offers)<input name="offerTerms" maxLength={1000} defaultValue={p?.offer_terms ?? ""} className={input} /></label>
    </fieldset>
  );
}
function CtaFields({ p }: { p?: PostRow }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <label className="text-sm">Button<select name="ctaType" defaultValue={p?.cta_type ?? ""} className={input}>{CTAS.map(c => <option key={c.v} value={c.v}>{c.l}</option>)}</select></label>
      <label className="text-sm">Button link (https, not needed for “Call now”)<input name="ctaUrl" type="url" defaultValue={p?.cta_url ?? ""} className={input} /></label>
    </div>
  );
}

export default async function PostsPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { ctx, db } = await requireCtx();
  const flash = { error: first(sp.error), ok: first(sp.ok) };
  const access = await gbpAccess(ctx.tenantId);
  if (!access.ok) return <Shell title="Google posts" flash={flash}><Empty title={access.enabled ? "No Google Business Profile plan" : "Coming soon"}>{access.enabled ? "Your business needs a Google Business Profile plan to use this." : <>Google Business Profile agents are not available yet. <Link className="text-brand" href="/products/gbp">Notify me</Link></>}</Empty></Shell>;
  const [locations, posts] = await Promise.all([listLocations(db, ctx), listPosts(db, ctx)]);
  const mayEdit = canEditDrafts(ctx.role) && !ctx.readOnly, mayApprove = canApprove(ctx.role) && !ctx.readOnly;
  const back = "/gbp/posts";

  return (
    <Shell title="Google posts" flash={flash} subtitle="Write a short brief and your agent drafts an update, event or offer for your Google listing. Nothing is published until it is approved."
      actions={<Link className={btnGhost} href="/gbp/reviews">Reviews</Link>}>
      {mayEdit && locations.length > 0 && (
        <form action={createPostAction} className={`${card} mb-8 space-y-3`}>
          <h2 className="text-lg font-medium">New post</h2>
          <input type="hidden" name="back" value={back} />
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-sm">Listing<select name="locationId" required className={input}>{locations.map(l => <option key={l.id} value={l.id}>{l.title}</option>)}</select></label>
            <label className="text-sm">Type<select name="topicType" className={input}>{TYPES.map(t => <option key={t.v} value={t.v}>{t.l}</option>)}</select></label>
          </div>
          <div><label className={label} htmlFor="brief">Brief for your agent</label>
            <textarea id="brief" name="brief" rows={2} maxLength={2000} className={input} placeholder="e.g. Admissions open for 2027-28, campus tours every Saturday 10 am to 1 pm" /></div>
          <details><summary className="cursor-pointer text-sm text-brand">Or write the text yourself</summary>
            <textarea name="summary" rows={4} maxLength={1500} className={`${input} mt-2`} placeholder="Leave empty to let your agent write it from the brief" /></details>
          <EventFields /><CtaFields />
          <button className={btn}>Create draft</button>
        </form>)}
      {locations.length === 0 && <Empty title="No Google listings connected">{ctx.role === "tenant_admin" ? <>Connect Google in <Link className="text-brand" href="/settings/integrations/google">Settings → Integrations</Link>.</> : "Ask your tenant admin to connect Google Business Profile."}</Empty>}

      <h2 className="mb-2 text-lg font-medium">Posts</h2>
      {posts.length === 0 ? <Empty title="No posts yet" /> : (
        <ul className="space-y-3">{posts.map(p => (
          <li key={p.id} className={card}>
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <div><span className="font-medium">{TYPES.find(t => t.v === p.topic_type)?.l}</span> <span className="text-slate-500">· {p.location_title} · created {istDateTime(p.created_at)}</span></div>
              <span className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-700">{POST_STATUS_LABEL[p.status] ?? p.status}{p.status === "approved" && p.publish_at ? ` for ${istDateTime(p.publish_at)}` : ""}{p.status === "published" ? ` ${istDateTime(p.published_at)}` : ""}</span>
            </div>
            {p.brief && <p className="mt-1 text-xs text-slate-500">Brief: {p.brief}</p>}
            {p.publish_error && p.status !== "published" && <p role="alert" className="mt-2 rounded border border-red-200 bg-red-50 px-2 py-1 text-sm text-red-800">{p.publish_error}</p>}
            {["draft", "failed"].includes(p.status) && mayEdit ? (
              <form className="mt-3 space-y-2">
                <input type="hidden" name="id" value={p.id} /><input type="hidden" name="back" value={back} /><input type="hidden" name="topicType" value={p.topic_type} />
                <textarea name="summary" rows={5} maxLength={1500} defaultValue={p.summary} className={input} aria-label="Post text" />
                {p.topic_type !== "STANDARD" && <EventFields p={p} />}
                <CtaFields p={p} />
                <div className="flex flex-wrap items-end gap-2">
                  <button formAction={updatePostAction} className={btnGhost}>Save changes</button>
                  {mayApprove && <><label className="text-sm">Publish at (optional)<input type="datetime-local" name="publishAt" className={input} /></label>
                    <button formAction={approvePostAction} className={btn}>Approve</button></>}
                  <button formAction={cancelPostAction} className={btnDanger}>Cancel</button>
                </div>
                <p className="text-xs text-slate-500">Approving saves the text above first. Leave “Publish at” empty to publish right away.</p>
              </form>
            ) : (
              <>
                <p className="mt-2 whitespace-pre-wrap text-sm">{p.summary}</p>
                {p.event_title && <p className="mt-1 text-xs text-slate-600">{p.event_title} · {istDateTime(p.event_start)} to {istDateTime(p.event_end)}{p.offer_coupon ? ` · code ${p.offer_coupon}` : ""}</p>}
                {p.status === "approved" && mayEdit && <form action={cancelPostAction} className="mt-2"><input type="hidden" name="id" value={p.id} /><input type="hidden" name="back" value={back} /><button className={btnDanger}>Cancel scheduled post</button></form>}
              </>
            )}
          </li>))}</ul>)}
    </Shell>
  );
}
