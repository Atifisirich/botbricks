import type { ConditionGroup, Operator, Rule } from "./definition";

/**
 * What a run knows about the thing that started it. Built from the triggering event (and refreshed from the database before
 * every step by the runner, so a condition after a wait sees current tags/fields).
 */
export interface RunContext {
  eventType: string;
  status?: string | null; outcome?: string | null; channel?: string | null; sentiment?: number | null; duration_sec?: number | null; direction?: string | null;
  conversationId?: string | null; agentId?: string | null; campaignId?: string | null;
  extracted?: Record<string, unknown>;
  contact?: { id?: string | null; name?: string | null; phone?: string | null; tags?: string[]; list_id?: string | null; custom?: Record<string, unknown>; no_answer_count?: number } | null;
  call?: { attempt?: number | null } | null;
  campaign?: { id?: string | null; name?: string | null; calls_placed?: number; calls_answered?: number } | null;
  review?: { rating?: number | null; text?: string | null } | null;
}

/** Read a dotted field path (validated by FIELD_RE) from the context. */
export function resolveField(ctx: RunContext, path: string): unknown {
  let cur: unknown = ctx;
  for (const part of path.split(".")) {
    if (cur === null || cur === undefined || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

const YES = new Set(["yes", "y", "true", "haan", "ha", "1"]);
const NO = new Set(["no", "n", "false", "nahi", "0"]);
/** Normalise for comparison: trimmed lowercase strings; booleans and yes/no words become "yes"/"no". */
export function norm(v: unknown): string {
  if (v === true) return "yes";
  if (v === false) return "no";
  if (v === null || v === undefined) return "";
  const s = String(v).trim().toLowerCase();
  if (YES.has(s)) return "yes";
  if (NO.has(s)) return "no";
  return s;
}
const toNum = (v: unknown): number | null => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "" && !Number.isNaN(Number(v.replace(/[,₹\s]/g, "")))) return Number(v.replace(/[,₹\s]/g, ""));
  return null;
};
const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;
const isEmpty = (v: unknown) => v === null || v === undefined || (typeof v === "string" && v.trim() === "") || (Array.isArray(v) && v.length === 0) || (typeof v === "object" && !Array.isArray(v) && Object.keys(v as object).length === 0);

function eq(actual: unknown, expected: unknown): boolean {
  if (Array.isArray(actual)) return actual.some(a => eq(a, expected));
  const an = toNum(actual), en = toNum(expected);
  if (an !== null && en !== null) return an === en;
  return norm(actual) === norm(expected);
}
function order(actual: unknown, expected: unknown): number | null {
  const an = toNum(actual), en = toNum(expected);
  if (an !== null && en !== null) return an - en;
  if (typeof actual === "string" && typeof expected === "string" && ISO_DATE.test(actual) && ISO_DATE.test(expected)) return actual.slice(0, 10) < expected.slice(0, 10) ? -1 : actual.slice(0, 10) > expected.slice(0, 10) ? 1 : 0;
  return null;
}

/** One comparison. Missing values never satisfy a comparison except is_empty / neq / not_contains. */
export function compare(actual: unknown, op: Operator, expected?: unknown): boolean {
  switch (op) {
    case "is_empty": return isEmpty(actual);
    case "not_empty": return !isEmpty(actual);
    case "eq": return !isEmpty(actual) && eq(actual, expected);
    case "neq": return !eq(actual, expected);
    case "contains": return Array.isArray(actual) ? actual.some(a => norm(a) === norm(expected)) : !isEmpty(actual) && norm(actual).includes(norm(expected));
    case "not_contains": return !compare(actual, "contains", expected);
    case "in": return Array.isArray(expected) && !isEmpty(actual) && expected.some(e => eq(actual, e));
    case "gt": case "gte": case "lt": case "lte": {
      const o = order(actual, expected); if (o === null) return false;
      return op === "gt" ? o > 0 : op === "gte" ? o >= 0 : op === "lt" ? o < 0 : o <= 0;
    }
  }
}

export const evalRule = (ctx: RunContext, r: Rule): boolean => compare(resolveField(ctx, r.field), r.op, r.value);
export function evalRules(ctx: RunContext, rules: readonly Rule[], match: "all" | "any" = "all"): boolean {
  if (!rules.length) return true;
  return match === "all" ? rules.every(r => evalRule(ctx, r)) : rules.some(r => evalRule(ctx, r));
}
export const evalGroup = (ctx: RunContext, g?: ConditionGroup | null): boolean => !g ? true : evalRules(ctx, g.rules, g.match);

/** Fill {{field.path}} placeholders (same paths as conditions) for emails and WhatsApp variables. Unknown fields become "". */
export function renderTemplate(text: string, ctx: RunContext): string {
  return text.replace(/\{\{\s*([a-z_][a-z0-9_.]*)\s*\}\}/gi, (_m, path: string) => {
    const v = resolveField(ctx, path);
    if (v === null || v === undefined) return "";
    if (Array.isArray(v)) return v.join(", ");
    if (typeof v === "object") return "";
    return String(v);
  });
}
