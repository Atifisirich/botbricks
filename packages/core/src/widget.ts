import { z } from "zod";

/** Validated widget config. The AI builder may ONLY emit this shape; the app renders/queries it itself. */
export const DATA_SOURCES = ["agent", "campaign", "channel", "tenant"] as const;
export const METRICS = ["count_calls", "count_connected", "sum_minutes", "avg_duration", "sum_cost", "avg_sentiment", "count_field_value", "sum_field", "avg_field", "conversion_rate"] as const;
export const GROUP_BY = ["none", "day", "week", "month", "agent", "campaign", "branch", "outcome", "channel", "field"] as const;
export const WIDGET_TYPES = ["kpi", "line", "bar", "pie", "donut", "funnel", "table", "leaderboard", "recent_calls", "outcome_breakdown", "branch_map", "wallet_meter", "note"] as const;

const Filter = z.object({
  field: z.string().regex(/^[a-z_][a-z0-9_]{0,63}$/),
  op: z.enum(["eq", "neq", "gt", "gte", "lt", "lte", "in"]),
  value: z.union([z.string(), z.number(), z.boolean(), z.array(z.union([z.string(), z.number()]))]),
}).strict();

export const WidgetConfig = z.object({
  type: z.enum(WIDGET_TYPES),
  title: z.string().min(1).max(120),
  source: z.object({ kind: z.enum(DATA_SOURCES), id: z.string().uuid().optional() }).strict(),
  metric: z.enum(METRICS).default("count_calls"),
  fieldKey: z.string().regex(/^[a-z_][a-z0-9_]{0,63}$/).optional(),
  groupBy: z.enum(GROUP_BY).default("none"),
  filters: z.array(Filter).max(10).default([]),
  dateRange: z.object({ preset: z.enum(["today", "7d", "30d", "this_month", "custom"]), from: z.string().optional(), to: z.string().optional() }).strict().default({ preset: "7d" }),
  text: z.string().max(2000).optional(),
}).strict().superRefine((c, ctx) => {
  if (["count_field_value", "sum_field", "avg_field"].includes(c.metric) && !c.fieldKey)
    ctx.addIssue({ code: "custom", message: "fieldKey required for field metrics", path: ["fieldKey"] });
  if (c.groupBy === "field" && !c.fieldKey)
    ctx.addIssue({ code: "custom", message: "fieldKey required when grouping by field", path: ["fieldKey"] });
  if (c.dateRange.preset === "custom" && (!c.dateRange.from || !c.dateRange.to))
    ctx.addIssue({ code: "custom", message: "custom range needs from/to", path: ["dateRange"] });
});
export type WidgetConfig = z.infer<typeof WidgetConfig>;

export const LayoutItem = z.object({ i: z.string(), x: z.number().int().min(0).max(11), y: z.number().int().min(0), w: z.number().int().min(1).max(12), h: z.number().int().min(1).max(20) });
export function parseWidgetConfig(json: unknown) { return WidgetConfig.safeParse(json); }
