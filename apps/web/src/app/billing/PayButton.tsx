"use client";
/** Opens Razorpay Checkout for an order the SERVER priced, then confirms the result with the server. Ported from Edcruiter's PayOnline. */
import { useState } from "react";
import { useRouter } from "next/navigation";

interface RzpWindow { Razorpay?: new (o: Record<string, unknown>) => { open: () => void } }
const SCRIPT = "https://checkout.razorpay.com/v1/checkout.js";

function loadCheckout(): Promise<void> {
  if ((window as unknown as RzpWindow).Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement("script"); s.src = SCRIPT;
    s.onload = () => resolve();
    s.onerror = () => { s.remove(); reject(new Error("Could not load the payment window. Check your connection.")); };
    document.body.appendChild(s);
  });
}

export default function PayButton({ order, label, disabled, variant = "primary" }: {
  order: { kind: "topup"; creditPaise: number } | { kind: "pack"; packId: string; extraAgents?: number; extraLandlines?: number; mobileNumbers?: number } | { kind: "bill"; billId: string };
  label: string; disabled?: boolean; variant?: "primary" | "secondary";
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const post = async (url: string, body: unknown) => {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || res.status === 202) throw new Error(data.error || "Could not make the payment.");
    return data;
  };
  const fail = (e: unknown) => setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not make the payment." });

  const pay = async () => {
    setBusy(true); setMsg(null);
    try {
      const started = await post("/billing/api/order", order);
      if (started.scheduled) { setMsg({ ok: true, text: started.message }); router.refresh(); setBusy(false); return; }
      await loadCheckout();
      const Rzp = (window as unknown as RzpWindow).Razorpay!;
      new Rzp({
        key: started.key_id, order_id: started.order_id, amount: started.amount, currency: "INR", name: "BotBricks", description: started.description,
        theme: { color: "#1d4ed8" }, modal: { ondismiss: () => setBusy(false) },
        handler: async (r: Record<string, string>) => {
          try { await post("/billing/api/verify", r); setMsg({ ok: true, text: "Payment received. Thank you." }); router.refresh(); }
          catch (e) { fail(e); } finally { setBusy(false); }
        },
      }).open();
    } catch (e) { fail(e); setBusy(false); }
  };
  const cls = variant === "primary" ? "bg-brand text-white" : "border border-brand text-brand";
  return (
    <span className="inline-flex flex-col gap-1">
      <button type="button" onClick={() => void pay()} disabled={busy || disabled} className={`rounded px-3 py-1.5 text-sm font-medium disabled:opacity-50 ${cls}`}>{busy ? "Working..." : label}</button>
      {msg && <span role="status" className={`text-xs ${msg.ok ? "text-green-700" : "text-red-700"}`}>{msg.text}</span>}
    </span>
  );
}
