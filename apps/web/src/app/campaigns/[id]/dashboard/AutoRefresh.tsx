"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Reloads the numbers while the page is open and in view, so a running campaign fills in by itself. */
export default function AutoRefresh({ seconds }: { seconds: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) router.refresh(); }, seconds * 1000);
    return () => clearInterval(t);
  }, [router, seconds]);
  return null;
}
