"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { applyChangesAction, suggestChangesAction } from "../actions";
import type { Change } from "@/lib/agents/assistant";

/** Say in plain words what was wrong; see the new wording; accept it or not. */
export default function ChangeBox({ agentId }: { agentId: string }) {
  const [text, setText] = useState("");
  const [changes, setChanges] = useState<Change[] | null>(null);
  const [note, setNote] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const suggest = () => start(async () => {
    setNote(null); setChanges(null);
    const r = await suggestChangesAction(agentId, text);
    if (!r.ok) setNote(r);
    else if (r.changes.length) setChanges(r.changes);
    else setNote({ ok: false, message: "Nothing needed changing. Try saying it another way." });
  });
  const accept = () => start(async () => {
    const r = await applyChangesAction(agentId, changes!.map(c => ({ part: c.part, after: c.after })));
    setNote(r);
    if (r.ok) { setChanges(null); setText(""); router.refresh(); }
  });
  return (
    <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm sm:p-5" aria-labelledby="change-h">
      <h2 id="change-h" className="text-lg font-medium">Tell it what to change</h2>
      <p className="mt-1 text-sm text-slate-600">After you hear a test call, say what was wrong in your own words. You see the new wording before it is saved. Save any edits above first.</p>
      <textarea className="mt-3 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand" rows={3} maxLength={1000}
        value={text} onChange={e => setText(e.target.value)} aria-label="What should change" placeholder="e.g. Replies are too long. Don't say super. Ask the class before talking about the test." />
      <button type="button" disabled={pending} onClick={suggest} className="mt-2 rounded-md bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60">{pending && !changes ? "Working…" : "Show me the change"}</button>
      {note && <p role={note.ok ? "status" : "alert"} className={`mt-3 rounded-md px-3 py-2 text-sm ${note.ok ? "bg-green-50 text-green-800" : "bg-red-50 text-red-800"}`}>{note.message}</p>}
      {changes && (
        <div className="mt-4 space-y-3">
          {changes.map(c => (
            <div key={c.part} className="rounded-md border border-slate-200 p-3">
              <p className="text-sm font-medium">{c.title}</p>
              <div className="mt-2 grid gap-3 sm:grid-cols-2">
                <div><p className="text-xs text-slate-500">Now</p><p className="max-h-64 overflow-auto whitespace-pre-wrap break-words text-sm text-slate-600">{c.before || "(empty)"}</p></div>
                <div><p className="text-xs text-slate-500">New</p><p className="max-h-64 overflow-auto whitespace-pre-wrap break-words text-sm text-slate-900">{c.after}</p></div>
              </div>
            </div>))}
          <div className="flex gap-2">
            <button type="button" disabled={pending} onClick={accept} className="rounded-md bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60">{pending ? "Saving…" : "Accept and save"}</button>
            <button type="button" disabled={pending} onClick={() => setChanges(null)} className="rounded-md border border-slate-300 px-4 py-2 text-sm text-slate-700">Discard</button>
          </div>
        </div>)}
    </section>
  );
}
