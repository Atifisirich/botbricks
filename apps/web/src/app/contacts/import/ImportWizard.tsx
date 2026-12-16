"use client";
import Link from "next/link";
import { useState } from "react";

interface Mapping { name: string; phone: string; tags?: string; custom: Record<string, string> }
interface Parsed { headers: string[]; total: number; truncated: boolean; sample: Record<string, string>[]; mapping: Mapping }
interface Problem { row: number; name: string; phone: string; reason: string }
interface Preview { total: number; willImport: number; invalid: number; duplicates: number; dnc: number; folded?: number; withSiblings?: number; problems: Problem[] }
interface Done { listId: string; imported: number; alreadyInList: number; invalid: number; duplicates: number; dnc: number; folded?: number; withSiblings?: number; problems: Problem[] }

const inputCls = "w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand";
const btn = "inline-flex items-center justify-center rounded-md bg-brand px-3 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50";
const btnGhost = "inline-flex items-center justify-center rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50";
const card = "rounded-lg border border-slate-200 bg-white p-4 shadow-sm";

export default function ImportWizard({ lists, initialListId, branches = [], restricted = false }: { lists: { id: string; name: string }[]; initialListId?: string; branches?: { id: string; name: string }[]; restricted?: boolean }) {
  const [file, setFile] = useState<File | null>(null);
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [mapping, setMapping] = useState<Mapping | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [target, setTarget] = useState<string>(initialListId && lists.some(l => l.id === initialListId) ? initialListId : "new");
  const [branchId, setBranchId] = useState(restricted && branches.length === 1 ? branches[0]!.id : "");
  const [newName, setNewName] = useState(""); const [listTags, setListTags] = useState(""); const [contactTags, setContactTags] = useState("");
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);

  async function call(intent: "parse" | "preview" | "import") {
    if (!file) throw new Error("Choose a file first.");
    const fd = new FormData(); fd.set("file", file); fd.set("intent", intent);
    if (mapping) fd.set("mapping", JSON.stringify(mapping));
    if (intent === "import") { if (target !== "new") fd.set("listId", target); fd.set("newListName", newName); if (branchId) fd.set("branchId", branchId); fd.set("listTags", listTags); fd.set("contactTags", contactTags); }
    const res = await fetch("/contacts/import/api", { method: "POST", body: fd });
    const body = await res.json().catch(() => ({ error: "We could not read the server's answer. Please try again." }));
    if (!res.ok) throw new Error(body.error ?? "Something went wrong. Please try again.");
    return body;
  }
  async function run(fn: () => Promise<void>) { setBusy(true); setError(null); try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : "Something went wrong."); } finally { setBusy(false); } }

  if (done) return (
    <div className={card}>
      <h2 className="text-lg font-medium">Import finished</h2>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
        <li><b>{done.imported}</b> contacts imported</li>
        {!!done.withSiblings && <li>{done.withSiblings} {done.withSiblings === 1 ? "parent has" : "parents have"} more than one child: one call covers all their children{done.folded ? ` (${done.folded} extra child ${done.folded === 1 ? "row was" : "rows were"} joined to their parent)` : ""}</li>}
        {done.alreadyInList > 0 && <li>{done.alreadyInList} were already in the list</li>}
        {done.invalid > 0 && <li>{done.invalid} skipped: missing name or invalid phone number</li>}
        {done.duplicates > 0 && <li>{done.duplicates} skipped: repeated number in the file</li>}
        {done.dnc > 0 && <li>{done.dnc} skipped: on a do-not-contact list</li>}
      </ul>
      <ProblemTable problems={done.problems} />
      <div className="mt-4 flex gap-2"><Link className={btn} href={`/contacts/lists/${done.listId}`}>Open the list</Link><Link className={btnGhost} href="/contacts/import" onClick={() => location.reload()}>Import another file</Link></div>
    </div>);

  const setCustomKey = (h: string, k: string) => setMapping(m => m && ({ ...m, custom: { ...m.custom, [h]: k } }));
  const toggleCustom = (h: string, on: boolean) => setMapping(m => {
    if (!m) return m; const custom = { ...m.custom };
    if (on) custom[h] = parsed ? suggestKey(h) : h; else delete custom[h];
    return { ...m, custom };
  });

  return (
    <div className="space-y-4">
      {error && <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</div>}

      <section className={card} aria-labelledby="s1">
        <h2 id="s1" className="mb-2 font-medium">1. Choose a file</h2>
        <input type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" aria-label="Contacts file" className="block w-full text-sm"
          onChange={e => { setFile(e.target.files?.[0] ?? null); setParsed(null); setMapping(null); setPreview(null); setError(null); }} />
        <p className="mt-1 text-xs text-slate-500">First row = column names. Up to 10,000 rows and 5 MB per file.</p>
        <button className={`${btn} mt-3`} disabled={!file || busy} onClick={() => run(async () => { const p: Parsed = await call("parse"); setParsed(p); setMapping(p.mapping); setPreview(null); })}>{busy && !parsed ? "Reading…" : "Read file"}</button>
      </section>

      {parsed && mapping && (
        <section className={card} aria-labelledby="s2">
          <h2 id="s2" className="mb-1 font-medium">2. Match your columns</h2>
          <p className="mb-3 text-sm text-slate-600">{parsed.total.toLocaleString("en-IN")} rows found{parsed.truncated ? " (only the first 10,000 are used)" : ""}. Name and phone are required. Extra columns can be used as variables in your agent script, like <code>{"{{student_name}}"}</code>.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Sel label="Name column *" value={mapping.name} headers={parsed.headers} onChange={v => setMapping({ ...mapping, name: v })} />
            <Sel label="Phone column *" value={mapping.phone} headers={parsed.headers} onChange={v => setMapping({ ...mapping, phone: v })} />
            <Sel label="Tags column (optional)" value={mapping.tags ?? ""} headers={parsed.headers} optional onChange={v => setMapping({ ...mapping, tags: v || undefined })} />
          </div>
          <h3 className="mt-4 mb-1 text-sm font-medium">Extra columns to keep as variables</h3>
          <div className="divide-y divide-slate-100 rounded-md border border-slate-200">
            {parsed.headers.filter(h => h !== mapping.name && h !== mapping.phone && h !== mapping.tags).map(h => (
              <label key={h} className="flex flex-wrap items-center gap-2 p-2 text-sm">
                <input type="checkbox" checked={h in mapping.custom} onChange={e => toggleCustom(h, e.target.checked)} />
                <span className="min-w-[8rem] font-medium">{h}</span>
                {h in mapping.custom && <><span className="text-slate-500">as</span><span className="text-slate-500">{"{{"}</span><input aria-label={`Variable name for ${h}`} className="w-40 rounded border border-slate-300 px-2 py-1" value={mapping.custom[h]} onChange={e => setCustomKey(h, e.target.value)} /><span className="text-slate-500">{"}}"}</span></>}
                <span className="ml-auto truncate text-xs text-slate-500">e.g. {parsed.sample[0]?.[h] ?? ""}</span>
              </label>))}
          </div>
          <button className={`${btn} mt-3`} disabled={busy} onClick={() => run(async () => setPreview(await call("preview")))}>{busy ? "Checking…" : "Check the numbers"}</button>
        </section>)}

      {preview && (
        <section className={card} aria-labelledby="s3">
          <h2 id="s3" className="mb-2 font-medium">3. Review and import</h2>
          <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
            <Stat n={preview.willImport} label="will be imported" good /><Stat n={preview.invalid} label="invalid (skipped)" /><Stat n={preview.duplicates} label="repeated numbers (skipped)" /><Stat n={preview.dnc} label="on do-not-contact (skipped)" />
          </div>
          {!!preview.withSiblings && <p className="mt-2 rounded-md bg-blue-50 px-3 py-2 text-sm text-blue-900">{preview.withSiblings} {preview.withSiblings === 1 ? "parent has" : "parents have"} more than one child. Each parent gets one call about all their children{preview.folded ? `: ${preview.folded} extra child ${preview.folded === 1 ? "row was" : "rows were"} joined to the parent's first row` : ""}.</p>}
          <ProblemTable problems={preview.problems} />
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div><label className="mb-1 block text-sm font-medium" htmlFor="target">Add to</label>
              <select id="target" className={inputCls} value={target} onChange={e => setTarget(e.target.value)}><option value="new">A new list…</option>{lists.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></div>
            {target === "new" && <div><label className="mb-1 block text-sm font-medium" htmlFor="nn">New list name *</label><input id="nn" className={inputCls} value={newName} onChange={e => setNewName(e.target.value)} placeholder="e.g. Class 5 – fee reminders" /></div>}
            {target === "new" && branches.length > 0 && <div><label className="mb-1 block text-sm font-medium" htmlFor="br">Branch{restricted ? " *" : " (optional)"}</label><select id="br" className={inputCls} value={branchId} onChange={e => setBranchId(e.target.value)}>{!restricted && <option value="">All branches</option>}{restricted && branches.length > 1 && <option value="">Choose a branch...</option>}{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>}
            {target === "new" && <div><label className="mb-1 block text-sm font-medium" htmlFor="lt">List tags (optional)</label><input id="lt" className={inputCls} value={listTags} onChange={e => setListTags(e.target.value)} placeholder="fees, 2026-27" /></div>}
            <div><label className="mb-1 block text-sm font-medium" htmlFor="ct">Tag every imported contact (optional)</label><input id="ct" className={inputCls} value={contactTags} onChange={e => setContactTags(e.target.value)} placeholder="class 5, hyderabad" /></div>
          </div>
          <button className={`${btn} mt-4`} disabled={busy || preview.willImport === 0 || (target === "new" && (!newName.trim() || (restricted && !branchId)))}
            onClick={() => run(async () => setDone(await call("import")))}>{busy ? "Importing…" : `Import ${preview.willImport.toLocaleString("en-IN")} contacts`}</button>
          {preview.willImport === 0 && <p className="mt-2 text-sm text-red-700">There is nothing valid to import. Check the column choices above.</p>}
        </section>)}
    </div>
  );
}

function suggestKey(h: string) { const k = h.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 64) || "field"; return /^[0-9]/.test(k) ? `f_${k}` : k; }
function Sel({ label, value, headers, onChange, optional }: { label: string; value: string; headers: string[]; onChange: (v: string) => void; optional?: boolean }) {
  return <div><label className="mb-1 block text-sm font-medium">{label}<select className={`${inputCls} mt-1 font-normal`} value={value} onChange={e => onChange(e.target.value)}><option value="">{optional ? "None" : "Choose a column…"}</option>{headers.map(h => <option key={h} value={h}>{h}</option>)}</select></label></div>;
}
function Stat({ n, label, good }: { n: number; label: string; good?: boolean }) {
  return <div className={`rounded-md border p-3 ${good ? "border-green-200 bg-green-50" : "border-slate-200 bg-slate-50"}`}><div className="text-xl font-semibold">{n.toLocaleString("en-IN")}</div><div className="text-slate-600">{label}</div></div>;
}
function ProblemTable({ problems }: { problems: Problem[] }) {
  if (!problems.length) return null;
  return (
    <details className="mt-3" open><summary className="cursor-pointer text-sm font-medium">Rows we skipped (first {problems.length})</summary>
      <div className="mt-2 overflow-x-auto rounded-md border border-slate-200"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-slate-600"><tr><th className="p-2">Row</th><th className="p-2">Name</th><th className="p-2">Phone</th><th className="p-2">Why</th></tr></thead>
        <tbody>{problems.map((p, i) => <tr key={i} className="border-t border-slate-100"><td className="p-2">{p.row || "—"}</td><td className="p-2">{p.name || "—"}</td><td className="p-2">{p.phone || "—"}</td><td className="p-2">{p.reason}</td></tr>)}</tbody></table></div></details>);
}
