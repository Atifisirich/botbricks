import { financeCsv, financeRows, groupFinance, type FinanceGroup, type FinanceQuery } from "@botbricks/billing";
import { pool } from "@/lib/db";
import { parseIstDate } from "./format";

export const GROUPS: { id: FinanceGroup; label: string }[] = [
  { id: "tenant", label: "Tenant" }, { id: "product", label: "Product" }, { id: "month", label: "Month" }, { id: "tenant_product", label: "Tenant and product" },
];

/** Parse ?from=YYYY-MM-DD&to=YYYY-MM-DD&group=...; default = current IST month. `to` is inclusive of that day. */
export function parseFinanceParams(sp: Record<string, string | string[] | undefined>, now = new Date()): { range: FinanceQuery; group: FinanceGroup; from: string; to: string } {
  const one = (k: string) => { const v = sp[k]; return Array.isArray(v) ? v[0] : v; };
  const ist = new Date(now.getTime() + 330 * 60_000);
  const first = `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}-01`;
  const today = ist.toISOString().slice(0, 10);
  const from = parseIstDate(one("from")) ? one("from")! : first;
  const to = parseIstDate(one("to")) ? one("to")! : today;
  const g = one("group");
  const group = GROUPS.some(x => x.id === g) ? (g as FinanceGroup) : "tenant";
  return { range: { from: parseIstDate(from)!, to: parseIstDate(to, true)! }, group, from, to };
}

export async function runFinance(range: FinanceQuery, group: FinanceGroup) {
  const rows = await financeRows(pool as never, range);
  return { rows, grouped: groupFinance(rows, group) };
}
export const csvFor = (grouped: ReturnType<typeof groupFinance>, group: FinanceGroup) => financeCsv(grouped, GROUPS.find(g => g.id === group)!.label.toLowerCase().replace(/ /g, "_"));
