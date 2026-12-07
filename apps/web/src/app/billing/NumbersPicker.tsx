"use client";
/** Change how many phone numbers the plan has. The server prices the order; this only shows the yearly figure. */
import { useState } from "react";
import { formatInr } from "@botbricks/core";
import PayButton from "./PayButton";

export default function NumbersPicker({ packId, extraAgents, included, landlines, mobiles, landlinePaise, mobilePaise, canPay }: {
  packId: string; extraAgents: number; included: number; landlines: number; mobiles: number;
  landlinePaise: number; mobilePaise: number; canPay: boolean;
}) {
  const [l, setL] = useState(landlines);
  const [m, setM] = useState(mobiles);
  const yearly = (el: number, mo: number) => el * landlinePaise + mo * mobilePaise - Math.min(included, mo) * landlinePaise;
  const total = { landlines: l + Math.max(0, included - m), mobiles: m };
  const changed = l !== landlines || m !== mobiles;
  const step = (v: number, set: (n: number) => void, d: number) => set(Math.min(20, Math.max(0, v + d)));
  const Stepper = ({ label, v, set, disabled }: { label: string; v: number; set: (n: number) => void; disabled: boolean }) => (
    <div className="flex items-center gap-2 text-sm">
      <span className="w-40">{label}</span>
      <button type="button" aria-label={`Fewer: ${label}`} className="h-7 w-7 rounded border disabled:opacity-40" disabled={disabled || v === 0} onClick={() => step(v, set, -1)}>−</button>
      <span className="w-6 text-center tabular-nums" aria-live="polite">{v}</span>
      <button type="button" aria-label={`More: ${label}`} className="h-7 w-7 rounded border disabled:opacity-40" disabled={disabled || v === 20} onClick={() => step(v, set, 1)}>+</button>
    </div>
  );
  return (
    <div className="mt-3 border-t pt-3">
      <div className="mb-1 text-sm font-medium">Phone numbers</div>
      <p className="mb-2 text-xs text-slate-500">
        Your pack includes {included} landline number{included === 1 ? "" : "s"}. Extra landline {formatInr(landlinePaise)}/yr; mobile number {formatInr(mobilePaise)}/yr
        {included > 0 ? ` (a mobile number replaces an included landline, so the first ${included === 1 ? "one costs" : `${included} cost`} ${formatInr(mobilePaise - landlinePaise)}/yr)` : ""}. GST extra.
      </p>
      <div className="space-y-1">
        {landlinePaise > 0 && <Stepper label="Extra landlines" v={l} set={setL} disabled={!canPay} />}
        {mobilePaise > 0 && <Stepper label="Mobile numbers" v={m} set={setM} disabled={!canPay} />}
      </div>
      <p className="mt-2 text-sm text-slate-700">
        You get {total.landlines} landline and {total.mobiles} mobile number(s). Numbers cost {formatInr(yearly(l, m))}/yr on top of the pack.
      </p>
      {changed && (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <PayButton order={{ kind: "pack", packId, extraAgents, extraLandlines: l, mobileNumbers: m }} label="Update numbers" disabled={!canPay || !packId} />
          <span className="text-xs text-slate-500">Adding numbers mid-year is charged pro-rata for the rest of the term. Removing them takes effect at renewal.</span>
        </div>
      )}
    </div>
  );
}
