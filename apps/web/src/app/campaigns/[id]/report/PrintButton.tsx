"use client";
/** Opens the browser's print window; "Save as PDF" there gives the report as a file. */
export default function PrintButton() {
  return <button type="button" onClick={() => window.print()} className="rounded-md bg-brand px-4 py-2 text-sm font-medium text-white hover:opacity-90">Print or save as PDF</button>;
}
