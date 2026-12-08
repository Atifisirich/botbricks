"use client";
import { useState, useTransition } from "react";
import { draftAction, questionsAction, readDocumentAction } from "./actions";

const input = "mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand";
const primary = "rounded-md bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60";

/** Common kinds of call: each fills in a starting description and the details such a call usually needs. */
const PURPOSES = [
  { label: "Parent meeting (PTM)", details: "Student name, Class, Meeting date", brief: "Call parents to invite them to the parent-teacher meeting about their child. Ask if they will attend and what time suits them." },
  { label: "Fee reminder", details: "Student name, Class, Amount due, Due date", brief: "Politely remind parents about the pending school fee. Ask when they will pay, and note any problem they mention." },
  { label: "Admission follow-up", details: "Student name, Class", brief: "Follow up with parents who asked about admission. Answer their questions and invite them to visit the campus." },
  { label: "Something else", details: "", brief: "" },
];

export default function DescribeForm({ languages, branchId, upload }: { languages: { code: string; label: string }[]; branchId?: string; upload?: boolean }) {
  const [description, setDescription] = useState("");
  const [doc, setDoc] = useState<{ name: string; text: string; cut: boolean } | null>(null);
  const [picked, setPicked] = useState<string[]>(["en"]);
  const [purpose, setPurpose] = useState(""), [known, setKnown] = useState("");
  const details = known.split(",").map(d => d.trim()).filter(Boolean);
  const choose = (name: string) => { const p = PURPOSES.find(x => x.label === name)!; setPurpose(name); setKnown(p.details); setDescription(p.brief); setQuestions(null); };
  const [questions, setQuestions] = useState<string[] | null>(null);
  const [answers, setAnswers] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  const write = (qs: string[]) => start(async () => {
    setError("");
    const r = await draftAction({ description, document: doc ?? undefined, languages: picked, details, answers: qs.map((question, i) => ({ question, answer: answers[i] ?? "" })) }, branchId);
    if (r) setError(r.message);
  });
  const next = () => start(async () => {
    setError("");
    const r = await questionsAction({ description, document: doc ?? undefined, languages: picked });
    if (!r.ok) { setError(r.message); return; }
    setQuestions(r.questions); setAnswers(r.questions.map(() => ""));
  });

  const read = (file: File | undefined) => {
    setDoc(null); setQuestions(null); setError("");
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) { setError("That file is too large. The limit is 4 MB."); return; }
    const form = new FormData(); form.set("file", file);
    start(async () => {
      const r = await readDocumentAction(form);
      if (r.ok) setDoc(r); else setError(r.message);
    });
  };

  return (
    <form data-no-pending className="mt-4 space-y-4" onSubmit={e => { e.preventDefault(); if (upload && !doc) setError("Choose your requirements file first."); else if (questions) write(questions); else next(); }}>
      <fieldset disabled={pending} className="space-y-4">
        <div>
          <span className="block text-sm font-medium text-slate-700">1. What kind of call is it?</span>
          <div className="mt-2 flex flex-wrap gap-2">
            {PURPOSES.map(p => <button key={p.label} type="button" aria-pressed={purpose === p.label} onClick={() => choose(p.label)}
              className={`rounded-full border px-3 py-1.5 text-sm ${purpose === p.label ? "border-brand bg-brand text-white" : "border-slate-300 bg-white text-slate-700 hover:border-brand"}`}>{p.label}</button>)}
          </div>
        </div>
        <div>
          <label className="block text-sm font-medium text-slate-700" htmlFor="known">2. What do you know about each person? (optional)</label>
          <input id="known" className={input} value={known} maxLength={400} onChange={e => setKnown(e.target.value)} placeholder="Student name, Class" />
          <p className="mt-1 text-xs text-slate-500">Separate with commas. These become columns in your contact sheet, and the agent can say them. The person&apos;s name is already included.</p>
        </div>
        {upload && (
          <div>
            <label className="block text-sm font-medium text-slate-700" htmlFor="doc">Your requirements file</label>
            <input id="doc" type="file" accept=".pdf,.docx,.txt" className="mt-1 block w-full text-sm" onChange={e => read(e.target.files?.[0])} />
            <p className="mt-1 text-xs text-slate-500">PDF, DOCX or TXT up to 4 MB. Write what the call is for, what the agent should say and ask, and the facts it may share. Scanned pages cannot be read. The text is also added to the agent&apos;s knowledge base, so leave out anything callers must not hear.</p>
            {doc && <p role="status" className="mt-2 text-sm text-green-700">Read {doc.name} ({doc.text.length.toLocaleString()} characters).{doc.cut ? " The file is long, so only the first part is used." : ""}</p>}
          </div>
        )}
        <div>
          <label className="block text-sm font-medium text-slate-700" htmlFor="brief">{upload ? "Anything to add? (optional)" : "What should the agent do?"}</label>
          <textarea id="brief" className={input} rows={upload ? 3 : 5} maxLength={3000} required={!upload} value={description} onChange={e => { setDescription(e.target.value); setQuestions(null); }}
            placeholder={upload ? "e.g. Keep it under two minutes and offer a callback." : "e.g. Call parents who enquired about admission for 2027, tell them about our campus visit on Saturday and ask if they will come."} />
          <p className="mt-1 text-xs text-slate-500">You can write in English, Hindi or Telugu.</p>
        </div>
        <div>
          <span className="block text-sm font-medium text-slate-700">Languages on the call</span>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
            {languages.map(l => (
              <label key={l.code} className="flex items-center gap-1.5 text-sm">
                <input type="checkbox" checked={picked.includes(l.code)} onChange={e => setPicked(e.target.checked ? [...picked, l.code] : picked.filter(c => c !== l.code))} />{l.label}
              </label>
            ))}
          </div>
          <p className="mt-1 text-xs text-slate-500">The call opens in the first language you tick.</p>
        </div>
        {questions && questions.length > 0 && (
          <div className="space-y-3 rounded-md border border-slate-200 bg-slate-50 p-3">
            <p className="text-sm font-medium">A few questions. Leave any blank if you are not sure.</p>
            {questions.map((q, i) => (
              <div key={i}><label className="block text-sm text-slate-700" htmlFor={`q${i}`}>{q}</label>
                <textarea id={`q${i}`} className={input} rows={2} maxLength={800} value={answers[i] ?? ""} onChange={e => setAnswers(answers.map((a, j) => j === i ? e.target.value : a))} /></div>
            ))}
          </div>
        )}
      </fieldset>
      {error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
      <button disabled={pending} className={primary}>{pending ? "Working… this can take a few minutes" : questions ? "Write the draft" : "Continue"}</button>
    </form>
  );
}
