import { z } from "zod";

/**
 * Workflow definition = the JSON stored in workflow_versions.definition. One trigger, optional conditions, ordered steps.
 * Strict on purpose (unknown keys are rejected): the builder UI is the only writer, and the runner trusts what passes here.
 */

export const DEFINITION_SCHEMA_VERSION = 1;
export const MAX_STEPS = 30;          // including steps inside branches
export const MAX_RULES = 10;
export const MAX_TOTAL_WAIT_DAYS = 30;

const uuid = z.string().uuid();
export const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const hhmm = z.string().regex(HHMM_RE, "Use a time like 09:30 (24-hour, IST).");
const stepId = z.string().regex(/^[a-z0-9_-]{1,40}$/, "Step ids are short lowercase codes.");

/**
 * Fields a condition can look at. Paths read the run context (see context.ts): the call result, what the agent collected
 * (`extracted.<field>`), the contact, the call attempt and (for Google reviews) the review.
 */
export const FIELD_RE = /^(status|outcome|channel|sentiment|duration_sec|direction|call\.attempt|contact\.(name|phone|tags|list_id|no_answer_count)|contact\.custom\.[a-z0-9_]{1,64}|extracted\.[a-z_][a-z0-9_]{0,63}|review\.(rating|text)|campaign\.(name|calls_answered|calls_placed))$/;
export const OPERATORS = ["eq", "neq", "contains", "not_contains", "gt", "gte", "lt", "lte", "is_empty", "not_empty", "in"] as const;
export type Operator = (typeof OPERATORS)[number];

export const RuleSchema = z.object({
  field: z.string().regex(FIELD_RE, "Pick a field from the list."),
  op: z.enum(OPERATORS),
  value: z.union([z.string().max(200), z.number(), z.boolean(), z.array(z.string().max(100)).max(20)]).optional(),
}).strict().superRefine((r, ctx) => {
  const needsValue = r.op !== "is_empty" && r.op !== "not_empty";
  if (needsValue && (r.value === undefined || r.value === "")) ctx.addIssue({ code: "custom", message: "Enter a value to compare with.", path: ["value"] });
  if (r.op === "in" && !Array.isArray(r.value)) ctx.addIssue({ code: "custom", message: "\"is one of\" needs a list of values.", path: ["value"] });
});
export type Rule = z.infer<typeof RuleSchema>;

export const ConditionGroupSchema = z.object({
  match: z.enum(["all", "any"]).default("all"),
  rules: z.array(RuleSchema).min(1).max(MAX_RULES),
}).strict();
export type ConditionGroup = z.infer<typeof ConditionGroupSchema>;

/* ---------------- triggers ---------------- */

export const CONVERSATION_STATUSES = ["completed", "no_answer", "busy", "voicemail", "failed"] as const;
export const CHANNELS = ["voice", "whatsapp"] as const;

export const TriggerSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("conversation.completed"),
    agentIds: z.array(uuid).max(50).default([]),
    campaignIds: z.array(uuid).max(50).default([]),
    channels: z.array(z.enum(CHANNELS)).max(2).default([]),
    statuses: z.array(z.enum(CONVERSATION_STATUSES)).max(5).default([]),
    outcomes: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
    fields: z.array(RuleSchema).max(MAX_RULES).default([]),
  }).strict(),
  z.object({ type: z.literal("campaign.completed"), campaignIds: z.array(uuid).max(50).default([]), agentIds: z.array(uuid).max(50).default([]) }).strict(),
  z.object({ type: z.literal("contact.added"), listIds: z.array(uuid).min(1, "Pick at least one list.").max(50) }).strict(),
  z.object({
    type: z.literal("schedule"),
    frequency: z.enum(["daily", "weekly"]),
    time: hhmm,
    days: z.array(z.number().int().min(0).max(6)).max(7).default([]), // 0 = Sunday; weekly only
  }).strict(),
  z.object({ type: z.literal("manual") }).strict(),
  z.object({ type: z.literal("gbp.review.received"), minRating: z.number().int().min(1).max(5).optional(), maxRating: z.number().int().min(1).max(5).optional() }).strict(),
]);
export type Trigger = z.infer<typeof TriggerSchema>;
export type TriggerType = Trigger["type"];
export const TRIGGER_TYPES: readonly TriggerType[] = ["conversation.completed", "campaign.completed", "contact.added", "schedule", "manual", "gbp.review.received"];

/** Triggers whose runs are about one contact (contact steps allowed). */
export const CONTACT_TRIGGERS: readonly TriggerType[] = ["conversation.completed", "contact.added", "manual"];

/* ---------------- steps ---------------- */

export const WaitStepSchema = z.object({
  id: stepId, type: z.literal("wait"),
  /** for = a fixed delay; next_day_at = tomorrow (IST) at `time`; at_next = the next time the clock shows `time` (IST). */
  mode: z.enum(["for", "next_day_at", "at_next"]),
  amount: z.number().int().min(1).max(720).optional(),
  unit: z.enum(["minutes", "hours", "days"]).optional(),
  time: hhmm.optional(),
}).strict().superRefine((s, ctx) => {
  if (s.mode === "for" && (!s.amount || !s.unit)) ctx.addIssue({ code: "custom", message: "Say how long to wait.", path: ["amount"] });
  if (s.mode !== "for" && !s.time) ctx.addIssue({ code: "custom", message: "Pick a time.", path: ["time"] });
});
export const CallStepSchema = z.object({ id: stepId, type: z.literal("call"), agentId: uuid }).strict();
export const WhatsAppStepSchema = z.object({
  id: stepId, type: z.literal("whatsapp"),
  templateName: z.string().regex(/^[a-z0-9_]{1,120}$/, "WhatsApp template names are lowercase letters, numbers and _."),
  language: z.string().regex(/^[a-z]{2}(_[A-Z]{2})?$/).default("en"),
  /** Template variables by position ("1", "2", ...) or name. Values may contain {{placeholders}}. */
  variables: z.record(z.string().regex(/^[a-z0-9_]{1,40}$/), z.string().max(500)).default({}),
}).strict();
export const WebhookStepSchema = z.object({ id: stepId, type: z.literal("webhook"), webhookId: uuid }).strict();
export const EmailStepSchema = z.object({
  id: stepId, type: z.literal("email"),
  to: z.enum(["admins", "managers", "everyone", "users"]),
  userIds: z.array(uuid).max(50).default([]),
  subject: z.string().trim().min(1, "Add a subject.").max(150),
  message: z.string().trim().min(1, "Add a message.").max(2000),
}).strict().superRefine((s, ctx) => { if (s.to === "users" && !s.userIds.length) ctx.addIssue({ code: "custom", message: "Pick who to email.", path: ["userIds"] }); });
export const TagStepSchema = z.object({ id: stepId, type: z.literal("tag"), action: z.enum(["add", "remove"]), tag: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9 _-]{0,39}$/, "Tags are short words (letters, numbers, - and _).") }).strict();
export const MoveListStepSchema = z.object({ id: stepId, type: z.literal("move_list"), listId: uuid }).strict();
export const MarkResultStepSchema = z.object({ id: stepId, type: z.literal("mark_result"), actioned: z.boolean().default(true), assignTo: uuid.nullable().default(null) }).strict();

export type WaitStep = z.infer<typeof WaitStepSchema>;
export type SimpleStep = WaitStep | z.infer<typeof CallStepSchema> | z.infer<typeof WhatsAppStepSchema> | z.infer<typeof WebhookStepSchema>
  | z.infer<typeof EmailStepSchema> | z.infer<typeof TagStepSchema> | z.infer<typeof MoveListStepSchema> | z.infer<typeof MarkResultStepSchema>;
const SIMPLE_BY_TYPE: Record<SimpleStep["type"], z.ZodTypeAny> = {
  wait: WaitStepSchema, call: CallStepSchema, whatsapp: WhatsAppStepSchema, webhook: WebhookStepSchema, email: EmailStepSchema,
  tag: TagStepSchema, move_list: MoveListStepSchema, mark_result: MarkResultStepSchema,
};

/**
 * Dispatch on `type` to the one matching schema, so errors name the real problem ("Pick a time.") instead of a generic
 * "invalid union" (z.discriminatedUnion cannot hold refined members).
 */
function byType<T>(map: Record<string, z.ZodTypeAny>, what: string): z.ZodType<T, z.ZodTypeDef, unknown> {
  return z.unknown().transform((v, ctx) => {
    const type = v && typeof v === "object" ? (v as { type?: unknown }).type : undefined;
    const schema = typeof type === "string" ? map[type] : undefined;
    if (!schema) { ctx.addIssue({ code: "custom", message: `Unknown ${what} type.` }); return z.NEVER; }
    const r = schema.safeParse(v);
    if (!r.success) { for (const i of r.error.issues) ctx.addIssue({ ...i, code: "custom", message: i.message, path: i.path } as z.IssueData); return z.NEVER; }
    return r.data as T;
  });
}
export const SimpleStepSchema = byType<SimpleStep>(SIMPLE_BY_TYPE, "step");

/** Condition branch. Arms hold simple steps only (no branch inside a branch), which keeps the builder readable. */
export const BranchStepSchema = z.object({
  id: stepId, type: z.literal("branch"),
  match: z.enum(["all", "any"]).default("all"),
  rules: z.array(RuleSchema).min(1).max(MAX_RULES),
  then: z.array(SimpleStepSchema).max(MAX_STEPS).default([]),
  else: z.array(SimpleStepSchema).max(MAX_STEPS).default([]),
}).strict();
export type BranchStep = z.infer<typeof BranchStepSchema>;
export type Step = BranchStep | SimpleStep;
export const StepSchema = byType<Step>({ ...SIMPLE_BY_TYPE, branch: BranchStepSchema }, "step");
export type StepType = Step["type"];
export const STEP_TYPES: readonly StepType[] = ["wait", "branch", "call", "whatsapp", "webhook", "email", "tag", "move_list", "mark_result"];
/** Steps that act on the run's contact. */
export const CONTACT_STEPS: readonly StepType[] = ["call", "whatsapp", "tag", "move_list"];
/** Steps that send something outside BotBricks (metered). A call is billed per minute by Calling Agents, not here. */
export const SENDING_STEPS: readonly StepType[] = ["whatsapp", "webhook", "email"];

export const DefinitionSchema = z.object({
  schemaVersion: z.literal(DEFINITION_SCHEMA_VERSION).default(DEFINITION_SCHEMA_VERSION),
  trigger: TriggerSchema,
  conditions: ConditionGroupSchema.optional(),
  steps: z.array(StepSchema).min(1, "Add at least one step.").max(MAX_STEPS),
}).strict().superRefine((d, ctx) => {
  const all = allSteps(d.steps);
  if (all.length > MAX_STEPS) ctx.addIssue({ code: "custom", message: `A workflow can have at most ${MAX_STEPS} steps.`, path: ["steps"] });
  const seen = new Set<string>();
  for (const s of all) { if (seen.has(s.id)) ctx.addIssue({ code: "custom", message: `Two steps share the id "${s.id}".`, path: ["steps"] }); seen.add(s.id); }
  if (d.trigger.type === "schedule" && d.trigger.frequency === "weekly" && !d.trigger.days.length) ctx.addIssue({ code: "custom", message: "Pick at least one day for a weekly schedule.", path: ["trigger", "days"] });
  const contactRun = CONTACT_TRIGGERS.includes(d.trigger.type);
  all.forEach(s => {
    if (!contactRun && CONTACT_STEPS.includes(s.type)) ctx.addIssue({ code: "custom", message: `"${STEP_LABEL[s.type]}" needs a contact, but this trigger (${TRIGGER_LABEL[d.trigger.type]}) has none.`, path: ["steps"] });
    if (s.type === "mark_result" && d.trigger.type !== "conversation.completed" && d.trigger.type !== "manual") ctx.addIssue({ code: "custom", message: "\"Mark the result\" only works when the workflow starts from a finished conversation.", path: ["steps"] });
  });
  const waitDays = all.filter((s): s is WaitStep => s.type === "wait").reduce((n, w) => n + (w.mode === "for" ? (w.amount ?? 0) * ({ minutes: 1 / 1440, hours: 1 / 24, days: 1 }[w.unit ?? "days"]) : 1), 0);
  if (waitDays > MAX_TOTAL_WAIT_DAYS) ctx.addIssue({ code: "custom", message: `Waits add up to more than ${MAX_TOTAL_WAIT_DAYS} days.`, path: ["steps"] });
});
export type Definition = z.infer<typeof DefinitionSchema>;
export type DefinitionInput = z.input<typeof DefinitionSchema>;

/** Every step, branch arms included, in document order. */
export function allSteps(steps: readonly Step[]): Step[] {
  const out: Step[] = [];
  for (const s of steps) { out.push(s); if (s.type === "branch") out.push(...s.then, ...s.else); }
  return out;
}

export type ValidationResult = { ok: true; definition: Definition } | { ok: false; errors: string[] };
/** Validate untrusted JSON (from the builder or the database) and return plain-English errors. */
export function validateDefinition(raw: unknown): ValidationResult {
  const r = DefinitionSchema.safeParse(raw);
  if (r.success) return { ok: true, definition: r.data };
  const errors = [...new Set(r.error.issues.map(i => i.code === "invalid_union_discriminator" ? "Pick what starts the workflow." : i.message))];
  return { ok: false, errors };
}

export const TRIGGER_LABEL: Record<TriggerType, string> = {
  "conversation.completed": "When a call or chat ends",
  "campaign.completed": "When a campaign finishes",
  "contact.added": "When a contact is added to a list",
  schedule: "On a schedule",
  manual: "When I run it",
  "gbp.review.received": "When a Google review arrives",
};
export const STEP_LABEL: Record<StepType, string> = {
  wait: "Wait", branch: "If / otherwise", call: "Call the contact", whatsapp: "Send a WhatsApp template", webhook: "Send to my system (webhook)",
  email: "Email the team", tag: "Tag the contact", move_list: "Move the contact to a list", mark_result: "Mark the result",
};
