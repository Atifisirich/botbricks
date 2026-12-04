import Link from "next/link";
export default function Agents() {
  return <main className="mx-auto max-w-6xl p-6"><Link href="/" className="text-sm text-brand">← Home</Link>
    <h1 className="mt-2 text-2xl font-semibold">Calling Agents</h1>
    <p className="mt-2 text-slate-600">No agents yet. The agent builder arrives in the next step.</p></main>;
}
