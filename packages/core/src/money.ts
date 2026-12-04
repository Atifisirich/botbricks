/**
 * The ONE rupee formatter. Exact (integer paise, never floats) with Indian digit grouping:
 * 123456789 paise -> "₹12,34,567.89". Use it everywhere money is shown: pages, emails, PDFs, CSV labels.
 */
export function formatInr(paise: number | string | bigint, withSymbol = true): string {
  const v = typeof paise === "bigint" ? paise : BigInt(Math.trunc(Number(paise)) || 0);
  const neg = v < 0n; const abs = neg ? -v : v;
  const rupees = (abs / 100n).toString(); const p = (abs % 100n).toString().padStart(2, "0");
  const last3 = rupees.slice(-3); const rest = rupees.slice(0, -3);
  const grouped = rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${last3}` : last3;
  return `${neg ? "-" : ""}${withSymbol ? "₹" : ""}${grouped}.${p}`;
}

/** Indian digit grouping for plain counts: 1234567 -> "12,34,567". */
export function formatIndianNumber(n: number): string {
  const neg = n < 0; const [int, frac] = Math.abs(n).toString().split(".");
  const last3 = int!.slice(-3); const rest = int!.slice(0, -3);
  const grouped = rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${last3}` : last3;
  return `${neg ? "-" : ""}${grouped}${frac ? `.${frac}` : ""}`;
}
