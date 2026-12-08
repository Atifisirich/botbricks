"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { agentChatAction, applyProposalAction } from "../actions";
import type { ChatMessage, Proposal } from "@/lib/agents/builder-chat";

interface Item { role: "user" | "assistant"; text: string; questions?: string[]; proposal?: Proposal; state?: "applied" | "skipped"; error?: boolean }

const STARTERS = [
  "Make the replies shorter and friendlier.",
  "Add a question: is the parent happy with the school bus?",
  "What is still missing for this agent to work well?",
];

/** What the model should remember of an earlier turn. */
const memory = (m: Item): ChatMessage => ({
  role: m.role,
  text: [m.text, ...(m.questions ?? []), m.proposal ? `(Suggested changes to: ${m.proposal.changes.map(c => c.title).join(", ")}. ${m.state === "applied" ? "Applied." : "Not applied."})` : ""].filter(Boolean).join("\n"),
});

/** Say what you want; answer its questions; look at the suggested change; apply it. */
export default function AiPanel({ agentId, isLive }: { agentId: string; isLive: boolean }) {
  const [items, setItems] = useState<Item[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<"" | "thinking" | "saving">("");
  const [, start] = useTransition();
  const router = useRouter();
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [items, busy]);
  // A running count shows it has not stuck.
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (busy !== "thinking") return;
    setSeconds(0);
    const t = setInterval(() => setSeconds(s => s + 1), 1000);
    return () => clearInterval(t);
  }, [busy]);

  const send = (said: string) => {
    const message = said.trim();
    if (!message || busy) return;
    const next: Item[] = [...items, { role: "user", text: message }];
    setItems(next); setText(""); setBusy("thinking");
    start(async () => {
      const r = await agentChatAction(agentId, next.filter(m => !m.error).map(memory)).catch(() => ({ ok: false as const, message: "That did not go through. Please send it again." }));
      setItems([...next, r.ok ? { role: "assistant", text: r.reply, questions: r.questions, proposal: r.proposal ?? undefined } : { role: "assistant", text: r.message, error: true }]);
      if (!r.ok) setText(message);
      setBusy("");
    });
  };
  const mark = (at: number, state: Item["state"]) => setItems(p => p.map((m, i) => i === at ? { ...m, state } : m));
  const apply = (at: number, proposal: Proposal) => {
    setBusy("saving");
    start(async () => {
      const r = await applyProposalAction(agentId, proposal.patch).catch(() => ({ ok: false, message: "That did not save. Please try again." }));
      if (r.ok) { mark(at, "applied"); router.refresh(); }
      setItems(p => [...p, { role: "assistant", text: r.message, error: !r.ok }]);
      setBusy("");
    });
  };
  // Only the newest suggestion can be applied: an older one was written for an older agent.
  const latest = items.reduce((found, m, i) => (m.proposal ? i : found), -1);

  return (
    <section aria-labelledby="ai-h" className="flex max-h-[75vh] flex-col rounded-lg border border-brand/40 bg-white shadow-sm lg:h-[calc(100vh-2rem)] lg:max-h-none">
      <div className="border-b border-slate-200 p-4">
        <h2 id="ai-h" className="text-lg font-medium">Build with AI</h2>
        <p className="mt-1 text-sm text-slate-600">Say what you want this agent to do. It asks what it needs and shows you the change before saving.{isLive ? " This agent is live, so an applied change is used by new campaigns." : ""}</p>
      </div>

      <div className="min-h-32 flex-1 space-y-3 overflow-y-auto p-4" aria-live="polite">
        {items.length === 0 && (
          <div className="space-y-2">
            <p className="text-sm text-slate-600">Type in your own words, or paste your whole script. For example:</p>
            {STARTERS.map(s => <button key={s} type="button" onClick={() => setText(s)} className="block w-full rounded-md border border-slate-200 px-3 py-2 text-left text-sm text-slate-700 hover:border-brand">{s}</button>)}
          </div>
        )}
        {items.map((m, i) => (
          <div key={i} className={m.role === "user" ? "ml-8" : "mr-2"}>
            <div className={`whitespace-pre-wrap break-words rounded-lg px-3 py-2 text-sm ${m.role === "user" ? "bg-brand text-white" : m.error ? "bg-red-50 text-red-800" : "bg-slate-100 text-slate-800"}`}>
              {m.text}
              {!!m.questions?.length && <ol className="mt-2 list-decimal space-y-1 pl-5">{m.questions.map((q, n) => <li key={n}>{q}</li>)}</ol>}
            </div>
            {m.proposal && (
              <div className="mt-2 rounded-lg border border-slate-200 p-3">
                <p className="text-sm font-medium">Suggested changes</p>
                {m.proposal.changes.map(c => (
                  <details key={c.title} className="mt-2">
                    <summary className="cursor-pointer text-sm text-brand">{c.title}</summary>
                    <p className="mt-1 text-xs font-medium text-slate-500">New</p>
                    <p className="max-h-56 overflow-auto whitespace-pre-wrap break-words text-sm text-slate-900">{c.after || "(empty)"}</p>
                    <p className="mt-2 text-xs font-medium text-slate-500">Now</p>
                    <p className="max-h-40 overflow-auto whitespace-pre-wrap break-words text-sm text-slate-500">{c.before || "(empty)"}</p>
                  </details>
                ))}
                {m.state ? <p className="mt-3 text-sm text-slate-600">{m.state === "applied" ? <>Applied. <a className="text-brand underline" href="#rehearse">Test it now</a></> : "Not applied."}</p>
                  : i !== latest ? <p className="mt-3 text-sm text-slate-500">Replaced by a newer suggestion.</p>
                  : (
                    <div className="mt-3 flex gap-2">
                      <button type="button" disabled={!!busy} onClick={() => apply(i, m.proposal!)} className="rounded-md bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60">{busy === "saving" ? "Saving…" : "Apply"}</button>
                      <button type="button" disabled={!!busy} onClick={() => mark(i, "skipped")} className="rounded-md border border-slate-300 px-4 py-2 text-sm text-slate-700">Not this</button>
                    </div>
                  )}
              </div>
            )}
          </div>
        ))}
        {busy === "thinking" && <p role="status" className="text-sm text-slate-500">Working on it… <span aria-hidden>{seconds}s</span>{seconds >= 15 ? " A long script can take a minute." : ""}</p>}
        <div ref={end} />
      </div>

      <form data-no-pending className="border-t border-slate-200 p-3" onSubmit={e => { e.preventDefault(); send(text); }}>
        <textarea className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand" rows={3} maxLength={12000}
          value={text} onChange={e => setText(e.target.value)} aria-label="Tell the AI what you want" placeholder="Tell me how your agent should be…"
          onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(text); } }} />
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="text-xs text-slate-500">Save your own edits in the form first.</span>
          <button disabled={!!busy || !text.trim()} className="rounded-md bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60">Send</button>
        </div>
      </form>
    </section>
  );
}
