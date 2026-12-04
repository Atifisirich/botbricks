"use client";
import { useEffect, useState, type ReactNode } from "react";

/** The phone menu: a full-screen sheet of the page's sections. The button says whether it is open. */
export function MobileMenu({ links, cta }: { links: readonly (readonly [string, string])[]; cta: ReactNode }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { document.documentElement.style.overflow = open ? "hidden" : ""; return () => { document.documentElement.style.overflow = ""; }; }, [open]);
  return (
    <>
      <button type="button" aria-expanded={open} aria-controls="mk-menu" onClick={() => setOpen(o => !o)}
        className="grid h-11 w-11 place-items-center rounded-full text-slate-900 xl:hidden">
        <span className="sr-only">{open ? "Close menu" : "Open menu"}</span>
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">{open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 8h16M4 16h16" />}</svg>
      </button>
      <div id="mk-menu" hidden={!open} className="fixed inset-x-0 bottom-0 top-[72px] z-40 bg-slate-50 px-6 pb-8 pt-6 xl:hidden">
        <nav aria-label="Sections" className="flex h-full flex-col">
          {links.map(([h, l]) => <a key={h} href={h} onClick={() => setOpen(false)} className="border-b border-slate-200 py-4 font-display text-3xl font-medium tracking-tight text-slate-900">{l}</a>)}
          <a href="/login" className="py-4 text-lg text-slate-600">Sign in</a>
          <div className="mt-auto" onClick={() => setOpen(false)}>{cta}</div>
        </nav>
      </div>
    </>
  );
}
