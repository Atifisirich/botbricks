"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { agentChatAction, applyProposalAction } from "../actions";
import { readDocumentAction } from "../new/describe/actions";
import type { Attached, ChatMessage, Proposal } from "@/lib/agents/builder-chat";

interface Item { role: "user" | "assistant"; text: string; questions?: string[]; proposal?: Proposal; state?: "applied" | "skipped"; error?: boolean }

const NEW_STARTERS = [
  "I want parent feedback, and to see urgent concerns first, by class.",
  "I want to remind people about fees and see who promised to pay, and when.",
  "Ask me what I want to see, then build the agent and dashboard.",
];
const DASHBOARD_STARTERS = [
  "What should this dashboard show me?",
  "Show the most urgent people first.",
  "Add a chart that splits the answers by a column in my contact list.",
];
const STARTERS = [
  "What is still missing for this agent to work well?",
  "Make the replies shorter and friendlier.",
  "Use a female voice and speak a little slower.",
];

/** What the model should remember of an earlier turn. */
const memory = (m: Item): ChatMessage => ({
  role: m.role,
  text: [m.text, ...(m.questions ?? []), m.proposal ? `(Suggested changes to: ${m.proposal.changes.map(c => c.title).join(", ")}. ${m.state === "applied" ? "Applied." : "Not applied."})` : ""].filter(Boolean).join("\n"),
});

/** Say what you want; answer its questions; look at the suggested change; apply it. */
export default function AiPanel({ agentId, isLive, isNew, tested, focus, place, seed }: { agentId: string; isLive: boolean; isNew: boolean; tested: boolean; focus: boolean; place?: "dashboard"; seed?: string }) {
  const [items, setItems] = useState<Item[]>([]);
  const [file, setFile] = useState<Attached | null>(null);
  const [reading, setReading] = useState(false);
  const [fileError, setFileError] = useState("");
  // The chat stays through a reload, and is gone when the browser tab is closed.
  const store = `ai-chat-${agentId}${place ? `-${place}` : ""}`;
  const onDashboard = place === "dashboard";
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    try { const saved = JSON.parse(sessionStorage.getItem(store) ?? "null"); if (saved) { setItems(saved.items ?? []); setFile(saved.file ?? null); } } catch { /* start empty */ }
    setLoaded(true);
  }, [store]);
  useEffect(() => {
    if (!loaded) return;
    try { sessionStorage.setItem(store, JSON.stringify({ items: items.slice(-30), file })); } catch { /* storage full or blocked: the chat just will not survive a reload */ }
  }, [loaded, store, items, file]);
  const attach = (picked: File | undefined) => {
    if (!picked) return;
    setFileError("");
    if (picked.size > 4 * 1024 * 1024) return setFileError("That file is too large. The limit is 4 MB.");
    setReading(true);
    const form = new FormData(); form.set("file", picked);
    readDocumentAction(form).catch(() => ({ ok: false as const, message: "That file did not upload. Please try again." })).then(r => {
      if (r.ok) { setFile({ name: r.name, text: r.text, fresh: true }); if (r.cut) setFileError("The file is long, so only the first part is read."); }
      else setFileError(r.message);
      setReading(false);
    });
  };
  const [text, setText] = useState(seed ?? "");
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
    const message = said.trim() || (file?.fresh ? `Please use the file I attached (${file.name}).` : "");
    if (!message || busy || reading) return;
    const next: Item[] = [...items, { role: "user", text: message }];
    setItems(next); setText(""); setBusy("thinking");
    start(async () => {
      const r = await agentChatAction(agentId, next.filter(m => !m.error).map(memory), file ?? undefined).catch(() => ({ ok: false as const, message: "That did not go through. Please send it again." }));
      setItems([...next, r.ok ? { role: "assistant", text: r.reply, questions: r.questions, proposal: r.proposal ?? undefined } : { role: "assistant", text: r.message, error: true }]);
      if (!r.ok) setText(message);
      else setFile(f => f && { ...f, fresh: false });
      setBusy("");
    });
  };
  const mark = (at: number, state: Item["state"]) => setItems(p => p.map((m, i) => i === at ? { ...m, state } : m));
  const apply = (at: number, proposal: Proposal) => {
    setBusy("saving");
    start(async () => {
      const r = await applyProposalAction(agentId, proposal.patch).catch(() => ({ ok: false, message: "That did not save. Please try again." }));
      if (r.ok) { mark(at, "applied"); router.refresh(); }
      const said = r.ok && onDashboard ? "Saved. The dashboard now follows this. A new question is only asked in campaigns you start from now." : r.message;
      setItems(p => [...p, { role: "assistant", text: said, error: !r.ok }]);
      setBusy("");
    });
  };
  // Only the newest suggestion can be applied: an older one was written for an older agent.
  const latest = items.reduce((found, m, i) => (m.proposal ? i : found), -1);

  return (
    <section aria-labelledby="ai-h" className={`flex max-h-[75vh] flex-col rounded-lg border border-brand/40 bg-white shadow-sm ${onDashboard ? "" : "lg:h-[calc(100vh-2rem)] lg:max-h-none"}`}>
      <div className="border-b border-slate-200 p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 id="ai-h" className="text-lg font-medium">Build with AI</h2>
          {items.length > 0 && <button type="button" disabled={!!busy} onClick={() => { setItems([]); setFile(null); setFileError(""); }} className="text-sm text-brand hover:underline disabled:opacity-60">Start over</button>}
        </div>
        <p className="mt-1 text-sm text-slate-600">{onDashboard ? "Say what you want to see here. It shows you the change before saving." : `Start with what you want to see after the calls. It builds the agent and the dashboard, and shows you each change before saving.${isLive ? " This agent is live, so an applied change is used by new campaigns." : ""}`}</p>
      </div>

      <div className="min-h-32 flex-1 space-y-3 overflow-y-auto p-4" aria-live="polite">
        {items.length === 0 && (
          <div className="space-y-2">
            <p className="text-sm text-slate-600">{isNew ? "Tell me who you want to call, why, and what you want to see afterwards. You can attach your script." : "Type in your own words, or attach your script. For example:"}</p>
            {(onDashboard ? DASHBOARD_STARTERS : isNew ? NEW_STARTERS : tested ? ["My test call did not go well. Check it and fix it.", ...STARTERS] : STARTERS).map(s => <button key={s} type="button" onClick={() => setText(s)} className="block w-full rounded-md border border-slate-200 px-3 py-2 text-left text-sm text-slate-700 hover:border-brand">{s}</button>)}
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
                {m.state ? <p className="mt-3 text-sm text-slate-600">{m.state !== "applied" ? "Not applied." : onDashboard ? "Applied." : <>Applied. <a className="text-brand underline" href="#rehearse">Test it now</a></>}</p>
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
        {file && (
          <p className="mb-2 flex items-center justify-between gap-2 rounded-md bg-slate-100 px-3 py-1.5 text-sm text-slate-700">
            <span className="truncate">File: {file.name}</span>
            <button type="button" onClick={() => setFile(null)} className="shrink-0 text-brand hover:underline">Remove</button>
          </p>
        )}
        {reading && <p role="status" className="mb-2 text-sm text-slate-500">Reading the file…</p>}
        {fileError && <p role="alert" className="mb-2 text-sm text-red-700">{fileError}</p>}
        <textarea autoFocus={focus} className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand" rows={3} maxLength={12000}
          value={text} onChange={e => setText(e.target.value)} aria-label="Tell the AI what you want" placeholder={onDashboard ? "Tell me what you want to see…" : "Tell me how your agent should be…"}
          onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(text); } }} />
        <div className="mt-2 flex items-center justify-between gap-2">
          <label className="cursor-pointer rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-700 focus-within:ring-1 focus-within:ring-brand hover:border-brand">
            Attach a file
            <input type="file" accept=".pdf,.docx,.txt" className="sr-only" disabled={!!busy || reading} onChange={e => { attach(e.target.files?.[0]); e.target.value = ""; }} />
          </label>
          <button disabled={!!busy || reading || (!text.trim() && !file?.fresh)} className="rounded-md bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60">Send</button>
        </div>
        <p className="mt-2 text-xs text-slate-500">PDF, Word or text.{onDashboard ? "" : " Save your own edits in the form first."}</p>
      </form>
    </section>
  );
}
