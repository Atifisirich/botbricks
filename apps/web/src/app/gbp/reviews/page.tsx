import Link from "next/link";
import { canApprove, listLocations, listReviews, REVIEW_STATUSES } from "@botbricks/gbp";
import { Shell, Empty, Pager, btn, btnGhost, card, first, input, istDateTime, pageParam, type SearchParams } from "@/lib/campaigns/ui";
import { requireCtx } from "@/lib/campaigns/action";
import { REVIEW_STATUS_LABEL, STAR, gbpAccess } from "@/lib/gbp";
import { approveReplyAction, regenerateDraftAction, saveDraftAction, skipReviewAction } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Google reviews" };
const PAGE = 20;
const STATUS_OPTIONS: Record<string, string> = { pending: "Waiting for approval", all: "All", published: "Reply published", failed: "Publishing failed", replied_externally: "Answered on Google", skipped: "No reply needed" };
const SENTIMENT_STYLE: Record<string, string> = { positive: "bg-green-100 text-green-800", neutral: "bg-slate-100 text-slate-700", negative: "bg-red-100 text-red-800" };

export default async function ReviewsPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { ctx, db } = await requireCtx();
  const flash = { error: first(sp.error), ok: first(sp.ok) };
  const access = await gbpAccess(ctx.tenantId);
  if (!access.ok) return <Shell title="Google reviews" flash={flash}><Empty title={access.enabled ? "No Google Business Profile plan" : "Coming soon"}>{access.enabled ? "Your business needs a Google Business Profile plan to use this." : <>Google Business Profile agents are not available yet. <Link className="text-brand" href="/products/gbp">Notify me</Link></>}</Empty></Shell>;

  const status = first(sp.status) ?? "pending";
  const f = { locationId: first(sp.location) || undefined, rating: Number(first(sp.rating)) || undefined, status: status && (REVIEW_STATUSES as readonly string[]).includes(status) ? status : undefined, page: pageParam(sp.page), pageSize: PAGE };
  const [locations, { rows, total }] = await Promise.all([listLocations(db, ctx), listReviews(db, ctx, f)]);
  const filterParams = { location: f.locationId, rating: f.rating ? String(f.rating) : undefined, status };
  const back = `/gbp/reviews?${new URLSearchParams(Object.entries({ ...filterParams, page: String(f.page) }).filter(([, v]) => v !== undefined) as [string, string][])}`;
  const mayApprove = canApprove(ctx.role) && !ctx.readOnly;

  return (
    <Shell title="Google reviews" flash={flash}
      subtitle={<>Your agent drafts a reply to every new review. {mayApprove ? "Check it, edit if needed, then approve to publish it on Google." : "You can read drafts; an admin or agent manager approves them."}</>}
      actions={<><Link className={btnGhost} href="/gbp/posts">Posts</Link>{ctx.role === "tenant_admin" && <Link className={btnGhost} href="/settings/integrations/google">Listings and settings</Link>}</>}>
      <form method="get" className="mb-4 grid gap-2 sm:grid-cols-4" aria-label="Filter reviews">
        <select name="location" defaultValue={f.locationId ?? ""} className={input} aria-label="Listing"><option value="">All listings</option>{locations.map(l => <option key={l.id} value={l.id}>{l.title}</option>)}</select>
        <select name="rating" defaultValue={f.rating ? String(f.rating) : ""} className={input} aria-label="Rating"><option value="">Any rating</option>{[5, 4, 3, 2, 1].map(n => <option key={n} value={n}>{n} star{n > 1 ? "s" : ""}</option>)}</select>
        <select name="status" defaultValue={status} className={input} aria-label="Status">{Object.entries(STATUS_OPTIONS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <button className={btnGhost}>Filter</button>
      </form>

      {locations.length === 0 ? <Empty title="No Google listings connected">{ctx.role === "tenant_admin" ? <>Connect Google in <Link className="text-brand" href="/settings/integrations/google">Settings → Integrations</Link>.</> : "Ask your tenant admin to connect Google Business Profile."}</Empty>
        : rows.length === 0 ? <Empty title={status === "pending" ? "Nothing waiting for approval" : "No reviews match"}>New reviews are fetched automatically; an admin can also use “Sync reviews now” in the listing settings.</Empty> : (
          <ul className="space-y-3">{rows.map(r => {
            const open = ["new", "draft", "failed"].includes(r.status);
            return (
              <li key={r.id} className={card}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="text-lg leading-none text-amber-500" aria-label={r.rating ? `${r.rating} out of 5 stars` : "No rating"}>{STAR(r.rating)}</div>
                    <div className="mt-1 text-sm"><span className="font-medium">{r.author_name || "A Google user"}</span> <span className="text-slate-500">· {r.location_title}{r.branch_name ? ` · ${r.branch_name}` : ""} · {istDateTime(r.review_created_at)}</span></div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1 text-xs">
                    {r.sentiment && <span className={`rounded px-2 py-0.5 font-medium ${SENTIMENT_STYLE[r.sentiment] ?? ""}`}>{r.sentiment}</span>}
                    {r.topic && r.topic !== "general" && <span className="rounded bg-slate-100 px-2 py-0.5 text-slate-700">{r.topic.replace(/_/g, " ")}</span>}
                    {r.needs_follow_up && <span className="rounded bg-amber-100 px-2 py-0.5 font-medium text-amber-800">needs follow-up</span>}
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-slate-700">{REVIEW_STATUS_LABEL[r.status] ?? r.status}</span>
                  </div>
                </div>
                <p className="mt-2 whitespace-pre-wrap text-sm text-slate-800">{r.comment || <span className="italic text-slate-500">Rating only, no text.</span>}</p>
                {r.conversation_id && <Link href={`/results/call/${r.conversation_id}`} className="text-xs text-brand">Open as a result</Link>}

                {r.status === "published" && <div className="mt-3 rounded-md border-l-4 border-green-500 bg-green-50 p-3 text-sm"><div className="text-xs font-medium text-green-800">Your reply{r.auto_published ? " (auto-published)" : ""} · {istDateTime(r.published_at)}</div><p className="mt-1 whitespace-pre-wrap">{r.published_reply}</p></div>}
                {r.status === "replied_externally" && r.external_reply && <div className="mt-3 rounded-md border-l-4 border-slate-400 bg-slate-50 p-3 text-sm"><div className="text-xs font-medium text-slate-700">Reply already on Google</div><p className="mt-1 whitespace-pre-wrap">{r.external_reply}</p></div>}
                {r.status === "failed" && r.publish_error && <p role="alert" className="mt-3 rounded border border-red-200 bg-red-50 px-2 py-1 text-sm text-red-800">Last attempt failed: {r.publish_error}</p>}

                {open && (mayApprove ? (
                  <form className="mt-3 space-y-2">
                    <input type="hidden" name="id" value={r.id} /><input type="hidden" name="back" value={back} />
                    <label className="block text-xs font-medium text-slate-600" htmlFor={`reply-${r.id}`}>Draft reply{r.draft_source === "ai" ? " (written by your agent)" : r.draft_source === "human" ? " (edited)" : r.draft_source === "template" ? " (template: AI not configured)" : ""}</label>
                    <textarea id={`reply-${r.id}`} name="reply" rows={4} maxLength={4000} defaultValue={r.draft_reply ?? ""} className={input} />
                    <div className="flex flex-wrap gap-2">
                      <button formAction={approveReplyAction} className={btn}>Approve and publish</button>
                      <button formAction={saveDraftAction} className={btnGhost}>Save draft</button>
                      <button formAction={regenerateDraftAction} className={btnGhost}>Write a new draft</button>
                      <button formAction={skipReviewAction} className={btnGhost}>No reply needed</button>
                    </div>
                  </form>
                ) : r.draft_reply ? <div className="mt-3 rounded-md border border-dashed border-slate-300 p-3 text-sm"><div className="text-xs font-medium text-slate-600">Draft reply (waiting for approval)</div><p className="mt-1 whitespace-pre-wrap">{r.draft_reply}</p></div> : null)}
              </li>);
          })}</ul>)}
      <Pager base="/gbp/reviews" page={f.page} pageSize={PAGE} total={total} params={filterParams} />
    </Shell>
  );
}
