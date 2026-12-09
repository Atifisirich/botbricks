import type { Review } from "@/lib/studio";
import { decideAction } from "@/app/studio/actions";

/** The business's answer: okay, or say what to change. It is a message to us; we make it live. */
export default function BusinessDecision({ review, back, canAnswer }: { review: Review; back: string; canAnswer: boolean }) {
  if (!canAnswer) return <p className="mt-3 text-sm text-slate-600">Your role is read-only. Ask your business admin to answer.</p>;
  return (
    <div className="mt-4 space-y-4">
      <form action={decideAction}>
        <input type="hidden" name="reviewId" value={review.id} /><input type="hidden" name="back" value={back} /><input type="hidden" name="decision" value="approved" />
        <button className="btn-primary btn-lg">Okay, make it live</button>
      </form>
      <form action={decideAction} className="space-y-2">
        <input type="hidden" name="reviewId" value={review.id} /><input type="hidden" name="back" value={back} /><input type="hidden" name="decision" value="changes" />
        <label className="block"><span className="label">Or tell us what to change</span><textarea name="note" required rows={3} maxLength={1000} className="input" placeholder="For example: say the school name earlier, and speak more slowly." /></label>
        <button className="btn-secondary">Send changes</button>
      </form>
    </div>
  );
}
