import { z } from "zod";
import { toE164IN } from "@botbricks/core";
import { enforceDisclosure, hasDisclosure, mainVoiceFor, noticeInScript, type ResultLogic } from "@botbricks/channels";

/** Plain-English error that is safe to show to end users. */
export class AppError extends Error {
  constructor(message: string, readonly code: "validation" | "forbidden" | "not_found" | "limit" = "validation", readonly details: string[] = []) { super(message); this.name = "AppError"; }
}

import { LANGUAGES, FIELD_KEY_RE, FIELD_TYPES, VOICEMAIL_MODES, MAX_DURATION_MIN, MAX_DURATION_MAX, type LanguageCode } from "./constants";
export * from "./constants";
const LANG_CODES = LANGUAGES.map(l => l.code) as [LanguageCode, ...LanguageCode[]];

export const fieldSchema = z.object({
  key: z.string().regex(FIELD_KEY_RE, "must start with a lowercase letter or underscore and use only lowercase letters, numbers and underscores (max 64 characters)"),
  label: z.string().trim().min(1, "needs a label").max(80, "label is too long (max 80 characters)"),
  type: z.enum(FIELD_TYPES, { errorMap: () => ({ message: "pick a valid type" }) }),
  options: z.array(z.string().trim().min(1).max(60)).max(20, "too many options (max 20)").optional(),
  required: z.boolean().default(false),
  /** The answer counts only when the caller's own words back it (ratings, concerns). Set by the team; the form keeps it as it is. */
  proof: z.boolean().optional(),
});
export type FieldInput = z.infer<typeof fieldSchema>;

export const detailSchema = z.object({
  key: z.string().regex(FIELD_KEY_RE, "must use lowercase letters, numbers and underscores"),
  label: z.string().trim().min(1, "needs a name").max(60, "name is too long (max 60 characters)"),
  example: z.string().trim().max(120, "example is too long (max 120 characters)").default(""),
});
const resultRuleSchema = z.object({
  group: z.enum(["act", "closed"]), when: z.string().trim().max(300, "A result rule is too long (max 300 characters)"),
  notWhen: z.string().trim().max(300, "A result rule is too long (max 300 characters)").default(""), proof: z.boolean(),
});

const optionalText = (max: number, what: string) => z.string().trim().max(max, `${what} is too long (max ${max} characters)`).default("");

/**
 * The agent's main voice: it speaks every language that has no voice of its own. A Cartesia or Inworld voice chosen
 * as the main voice is kept as it is. Otherwise it follows the first language that has a voice picked (in the agent's
 * language order), so a voice picked earlier and since removed never stays behind out of sight.
 */
export function mainVoiceOf(voiceId: string | undefined, picks: Record<string, string>, languages: string[]): string | undefined {
  if (voiceId && /^(cartesia|inworld):/.test(voiceId)) return voiceId;
  const first = languages.map(l => picks[l]).find(Boolean);
  return first ? mainVoiceFor(first, languages) : voiceId;
}

export const agentInputSchema = z.object({
  name: z.string().trim().min(1, "Give the agent a name").max(120, "Name is too long (max 120 characters)"),
  job: optionalText(200, "Job"),
  description: optionalText(1000, "Description"),
  voiceId: z.string().trim().max(200).optional().transform(v => v || undefined),
  languages: z.array(z.enum(LANG_CODES, { errorMap: () => ({ message: "Unsupported language" }) })).min(1, "Pick at least one language"),
  openingLine: optionalText(500, "Opening line"),
  instructions: optionalText(12000, "Instructions"),
  overview: optionalText(2000, "About this call"),
  style: optionalText(2500, "How it should sound"),
  rules: optionalText(3000, "Always and never"),
  knowledgeText: optionalText(200_000, "Knowledge base text"),
  languageVoices: z.record(z.string(), z.string().max(200)).default({}),
  /** Which company speaks the Standard voices: Standard 1 is Plivo, Standard 2 Sarvam. Unset follows the business's setting. */
  voiceEngine: z.enum(["plivo", "sarvam"]).optional(),
  voiceTuning: z.object({
    pace: z.number().min(0.5).max(2), volume: z.number().min(0.5).max(2), pitch: z.number().min(-0.5).max(0.5), expressiveness: z.number().min(0.1).max(1), streaming: z.boolean(), smartTurns: z.boolean(),
  }).partial().default({}),
  fields: z.array(fieldSchema).max(30, "Too many fields (max 30)").default([]),
  details: z.array(detailSchema).max(15, "Too many details (max 15)").default([]),
  resultRules: z.record(z.string(), resultRuleSchema).default({}),
  outcomes: z.array(z.string().trim().min(1).max(60, "Outcome is too long (max 60 characters)")).max(20, "Too many outcomes (max 20)").default([]),
  transferNumber: z.string().trim().optional().transform(v => v || undefined),
  dashboard: z.object({ goal: z.string().trim().max(300, "The dashboard goal is too long (max 300 characters)").default(""), breakdowns: z.array(z.string().regex(FIELD_KEY_RE)).max(8, "Too many charts (max 8)").default([]) }).optional(),
  voicemail: z.enum(VOICEMAIL_MODES, { errorMap: () => ({ message: "Pick a voicemail behaviour" }) }).default("hangup"),
  /** What the editor page was opened on (getAgent's stamp). Saving is refused when the agent has changed since. */
  baseStamp: z.string().max(64).optional(),
  maxDurationSec: z.coerce.number({ invalid_type_error: "Max call length must be a number" }).int("Max call length must be a whole number")
    .min(MAX_DURATION_MIN, `Max call length must be at least ${MAX_DURATION_MIN} seconds`).max(MAX_DURATION_MAX, `Max call length can be at most ${MAX_DURATION_MAX / 60} minutes`).default(300),
});
export type AgentInput = z.input<typeof agentInputSchema>;

/** What is stored in agent_versions.config (camelCase keys are what the worker's snapshot loader reads). */
export interface AgentConfig {
  job: string; voiceId?: string; languages: LanguageCode[]; openingLine: string; instructions: string;
  overview?: string; style?: string; rules?: string;
  /** Only the settings moved away from the voice's own. */
  languageVoices?: Record<string, string>;
  /** Standard 1 (Plivo) or Standard 2 (Sarvam). Unset follows the business's voice engine. */
  voiceEngine?: "plivo" | "sarvam";
  voiceTuning?: { pace?: number; volume?: number; pitch?: number; expressiveness?: number; streaming?: boolean; smartTurns?: boolean };
  outcomes: string[]; transferNumber?: string; voicemail: (typeof VOICEMAIL_MODES)[number]; maxDurationSec: number;
  fields: FieldInput[];
  /** What the contact sheet should hold for each person, used as {{key}} in the script. */
  details?: z.infer<typeof detailSchema>[];
  /** What to show after the calls. Chosen with the assistant; the form keeps it as it is. */
  dashboard?: { goal: string; breakdowns: string[] };
  /** When each outcome may be chosen. An outcome with no rule here uses the standard one. */
  resultRules?: Record<string, z.infer<typeof resultRuleSchema>>;
  /** Results worked out from the noted answers, in order, instead of guessed from the call. Set by the team; the form keeps it as it is. */
  resultLogic?: ResultLogic;
  /** Knowledge pinned into this version (prioritised, <= 12000 chars joined). Campaigns pinned to the version keep exactly this. */
  knowledge?: string[];
}
export interface NormalizedAgent { name: string; description: string; knowledgeText: string; config: AgentConfig }

export interface NormalizeCtx { businessName: string; recording?: boolean; /** Language codes the voice provider can speak; Urdu only allowed if listed. */ providerLanguages?: string[] }

/** Looser than hasDisclosure(): also accepts the "automated AI assistant" wording our templates use, so we do not double-disclose. */
export function isDisclosed(line: string) { return hasDisclosure(line) || /\bautomated\s+(ai\s+)?(voice\s+)?assistant\b|\bAI\s+assistant\b/i.test(line); }
/** The opening line with the recording notice added when calls are recorded. Saying it is AI is the business's choice. */
export function ensureDisclosure(opening: string, businessName: string, recording = true, script?: string): string {
  if (isDisclosed(opening)) {
    let line = opening.trim();
    if (recording && !/record/i.test(line) && !noticeInScript(script)) line += " This call may be recorded.";
    return line;
  }
  return enforceDisclosure(opening, businessName, recording, script);
}

function fieldProblems(fields: FieldInput[]): string[] {
  const out: string[] = [], seen = new Set<string>();
  for (const f of fields) {
    if (seen.has(f.key)) out.push(`Two fields use the key "${f.key}". Each field needs its own key.`);
    seen.add(f.key);
    if (f.type === "choice" && (!f.options || f.options.length < 2)) out.push(`Field "${f.label}" is a choice, so it needs at least two options.`);
  }
  return out;
}

const TOP_LEVEL = new Set(["name", "job", "description", "languages", "openingLine", "instructions", "overview", "style", "rules", "knowledgeText", "outcomes", "voicemail", "maxDurationSec", "voiceId", "languageVoices", "voiceTuning", "fields", "resultRules"]);
function describeIssue(path: (string | number)[], message: string): string {
  const [a, i, b] = path;
  if (a === "fields" && typeof i === "number") return `Field ${i + 1}${b ? ` (${String(b)})` : ""}: ${message}`;
  return TOP_LEVEL.has(String(a)) || a === undefined ? message : `${String(a)}: ${message}`;
}

/** Validate raw form input and produce the stored shape. Throws AppError with plain-English messages. */
export function normalizeAgentInput(raw: unknown, ctx: NormalizeCtx): NormalizedAgent {
  const parsed = agentInputSchema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues.map(i => describeIssue(i.path, i.message));
    throw new AppError(details[0] ?? "Please check the form.", "validation", details);
  }
  const d = parsed.data;
  const problems = fieldProblems(d.fields);
  const taken = new Set(["name", "phone", "contact_name", "business_name"]);
  for (const x of d.details) {
    if (taken.has(x.key)) problems.push(`"${x.label}" is already filled in for every call. Remove it from the details.`);
    taken.add(x.key);
  }
  if (d.languages.includes("ur") && !(ctx.providerLanguages ?? []).includes("ur")) problems.push("Urdu is not supported by the current voice provider. Remove Urdu or switch provider.");
  let transferNumber: string | undefined;
  if (d.transferNumber) {
    transferNumber = toE164IN(d.transferNumber) ?? undefined;
    if (!transferNumber) problems.push("The transfer number is not valid. Enter an Indian mobile number, for example 98765 43210 or +91 98765 43210.");
  }
  if (problems.length) throw new AppError(problems[0]!, "validation", problems);
  const outcomes = [...new Set(d.outcomes)];
  const fields = d.fields.map(f => ({ ...f, options: f.type === "choice" ? [...new Set(f.options ?? [])] : undefined }));
  return {
    name: d.name, description: d.description, knowledgeText: d.knowledgeText,
    config: {
      job: d.job, voiceId: mainVoiceOf(d.voiceId, d.languageVoices, d.languages), languages: [...new Set(d.languages)],
      languageVoices: Object.fromEntries(Object.entries(d.languageVoices).filter(([l, id]) => id && d.languages.includes(l as never))), openingLine: ensureDisclosure(d.openingLine, ctx.businessName, ctx.recording ?? true, d.instructions),
      ...(d.dashboard ? { dashboard: d.dashboard } : {}),
      ...(d.voiceEngine ? { voiceEngine: d.voiceEngine } : {}),
      instructions: d.instructions, overview: d.overview, style: d.style, rules: d.rules, voiceTuning: d.voiceTuning, outcomes, transferNumber, voicemail: d.voicemail, maxDurationSec: d.maxDurationSec, fields, details: d.details,
      // A rule with nothing written in it falls back to the standard one.
      resultRules: Object.fromEntries(outcomes.flatMap(o => d.resultRules[o]?.when ? [[o, d.resultRules[o]!]] : [])),
    },
  };
}

export type Role = "tenant_admin" | "agent_manager" | "viewer";
export function assertCanWrite(role: Role) { if (role === "viewer") throw new AppError("Your role is read-only. Ask an admin or agent manager to make this change.", "forbidden"); }

/** Fill {{business_name}} in template text. Other {{vars}} are per-contact and stay as-is. */
export const fillBusinessName = (s: string, name: string) => s.replaceAll("{{business_name}}", name);
