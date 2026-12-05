"use client";
import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";

/**
 * Instant feedback for every click that waits on the server, app-wide, without touching each form:
 * - a submitted form's button shows a spinner and ignores further clicks (data-pending), so double submits can't happen;
 * - a top progress bar runs while a form action or an in-app link navigation is in flight (html[data-nav-pending]).
 * Cleared when the URL changes (redirect / navigation), when React resets the form after a successful action, or after a fallback.
 * The button is never `disabled`: that would drop its name/value from the submitted FormData.
 */
const FALLBACK_MS = 12_000;
let timer: ReturnType<typeof setTimeout> | undefined;

function clearAll() {
  if (timer) clearTimeout(timer);
  timer = undefined;
  delete document.documentElement.dataset.navPending;
  document.querySelectorAll<HTMLElement>("[data-pending]").forEach(el => { delete el.dataset.pending; el.removeAttribute("aria-busy"); });
}

function startPending(button?: HTMLElement | null) {
  document.documentElement.dataset.navPending = "1";
  if (button) { button.dataset.pending = "true"; button.setAttribute("aria-busy", "true"); }
  if (timer) clearTimeout(timer);
  timer = setTimeout(clearAll, FALLBACK_MS);
}

export default function PendingFeedback() {
  const pathname = usePathname();
  const search = useSearchParams();

  useEffect(() => { clearAll(); }, [pathname, search]);

  useEffect(() => {
    const onSubmit = (e: Event) => {
      const form = e.target as HTMLFormElement;
      if (form.dataset.noPending !== undefined || form.target === "_blank") return;
      const submitter = (e as SubmitEvent).submitter ?? form.querySelector<HTMLElement>("button:not([type=button]),input[type=submit]");
      // A form whose action is a plain GET to a file download never navigates; let the fallback clear it quickly.
      startPending(submitter);
    };
    const onReset = () => clearAll();
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a");
      if (!a || !a.href || a.target === "_blank" || a.hasAttribute("download")) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin) return;
      if (url.pathname === location.pathname && url.search === location.search) return;   // same page / hash link
      startPending(null);
    };
    document.addEventListener("submit", onSubmit, true);
    document.addEventListener("reset", onReset, true);
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("submit", onSubmit, true);
      document.removeEventListener("reset", onReset, true);
      document.removeEventListener("click", onClick, true);
    };
  }, []);

  return null;
}
