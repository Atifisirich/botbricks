"use client";
import { useActionState, useState, type ReactNode } from "react";
import type { FormState } from "./actions";

/** A form wired to a server action that returns {error, ok, secret}. A returned secret is displayed once with a copy button. */
export default function ActionForm({ action, children, className, confirm }: {
  action: (prev: FormState, f: FormData) => Promise<FormState>; children: ReactNode; className?: string; confirm?: string;
}) {
  const [state, formAction, pending] = useActionState(action, {} as FormState);
  const [copied, setCopied] = useState(false);
  return (
    <form data-no-pending action={formAction} className={className} onSubmit={e => { if (confirm && !window.confirm(confirm)) e.preventDefault(); }} aria-busy={pending}>
      {children}
      {state.error && <p role="alert" className="mt-2 rounded border border-red-200 bg-red-50 px-2 py-1 text-sm text-red-800">{state.error}</p>}
      {state.ok && !state.secret && <p role="status" className="mt-2 text-sm text-green-700">{state.ok}</p>}
      {state.secret && (
        <div role="status" className="mt-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm">
          <p className="font-medium text-amber-900">{state.ok} Copy the {state.secret.label.toLowerCase()} now. For your security it will not be shown again.</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <code className="break-all rounded bg-white px-2 py-1 text-xs">{state.secret.value}</code>
            <button type="button" className="rounded border border-slate-300 bg-white px-2 py-1 text-xs" onClick={() => { navigator.clipboard?.writeText(state.secret!.value).then(() => setCopied(true)); }}>{copied ? "Copied" : "Copy"}</button>
          </div>
        </div>)}
    </form>
  );
}
