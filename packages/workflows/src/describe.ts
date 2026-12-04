import type { Definition, Operator, Rule, Step, Trigger } from "./definition";
import { TRIGGER_LABEL } from "./definition";

/** Names for ids, so sentences read "Call with Fee Reminder" instead of a uuid. Missing ids fall back to "(removed)". */
export interface Names { agents?: Record<string, string>; lists?: Record<string, string>; webhooks?: Record<string, string>; users?: Record<string, string>; campaigns?: Record<string, string> }

export const FIELD_LABELS: Record<string, string> = {
  status: "call status", outcome: "outcome", channel: "channel", sentiment: "sentiment", duration_sec: "call length (seconds)", direction: "direction",
  "call.attempt": "call attempt number", "contact.name": "contact name", "contact.phone": "contact phone", "contact.tags": "contact tags",
  "contact.list_id": "contact list", "contact.no_answer_count": "times not answered", "review.rating": "review stars", "review.text": "review text",
  "campaign.name": "campaign name", "campaign.calls_answered": "calls answered", "campaign.calls_placed": "calls placed",
};
export const OP_LABELS: Record<Operator, string> = {
  eq: "is", neq: "is not", contains: "contains", not_contains: "does not contain", gt: "is more than", gte: "is at least", lt: "is less than", lte: "is at most",
  is_empty: "is empty", not_empty: "is filled in", in: "is one of",
};
export const fieldLabel = (f: string) => FIELD_LABELS[f] ?? (f.startsWith("extracted.") ? `"${f.slice(10).replace(/_/g, " ")}"` : f.startsWith("contact.custom.") ? `contact's ${f.slice(15).replace(/_/g, " ")}` : f);
const val = (v: Rule["value"]) => Array.isArray(v) ? v.join(" or ") : typeof v === "boolean" ? (v ? "yes" : "no") : String(v ?? "");
export const ruleSentence = (r: Rule) => r.op === "is_empty" || r.op === "not_empty" ? `${fieldLabel(r.field)} ${OP_LABELS[r.op]}` : `${fieldLabel(r.field)} ${OP_LABELS[r.op]} ${val(r.value)}`;
export const rulesSentence = (rules: readonly Rule[], match: "all" | "any") => rules.map(ruleSentence).join(match === "all" ? " and " : " or ");

const name = (m: Record<string, string> | undefined, id: string) => m?.[id] ?? "(removed)";
const list = (xs: string[]) => xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} or ${xs[xs.length - 1]}`;
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const time12 = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number) as [number, number]; return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`; };

export function triggerSentence(t: Trigger, n: Names = {}): string {
  switch (t.type) {
    case "conversation.completed": {
      const parts = [t.channels.length === 1 ? (t.channels[0] === "voice" ? "When a call ends" : "When a WhatsApp chat ends") : "When a call or chat ends"];
      if (t.agentIds.length) parts.push(`with ${list(t.agentIds.map(id => name(n.agents, id)))}`);
      if (t.campaignIds.length) parts.push(`in ${list(t.campaignIds.map(id => name(n.campaigns, id)))}`);
      if (t.statuses.length) parts.push(`as ${list(t.statuses.map(s => s.replace(/_/g, " ")))}`);
      if (t.outcomes.length) parts.push(`with outcome ${list(t.outcomes)}`);
      if (t.fields.length) parts.push(`where ${rulesSentence(t.fields, "all")}`);
      return parts.join(" ");
    }
    case "campaign.completed": return `When ${t.campaignIds.length ? list(t.campaignIds.map(id => name(n.campaigns, id))) : "any campaign"} finishes${t.agentIds.length ? ` (agent ${list(t.agentIds.map(id => name(n.agents, id)))})` : ""}`;
    case "contact.added": return `When a contact is added to ${list(t.listIds.map(id => name(n.lists, id)))}`;
    case "schedule": return t.frequency === "daily" ? `Every day at ${time12(t.time)} IST` : `Every ${list(t.days.map(d => DAYS[d]!))} at ${time12(t.time)} IST`;
    case "manual": return "When someone presses Run";
    case "gbp.review.received": return `When a Google review arrives${t.minRating || t.maxRating ? ` rated ${t.minRating ?? 1} to ${t.maxRating ?? 5} stars` : ""}`;
  }
}

export function stepSentence(s: Step, n: Names = {}): string {
  switch (s.type) {
    case "wait": return s.mode === "for" ? `Wait ${s.amount} ${s.amount === 1 ? s.unit?.replace(/s$/, "") : s.unit}` : s.mode === "next_day_at" ? `Wait until the next day at ${time12(s.time ?? "09:00")} IST` : `Wait until ${time12(s.time ?? "09:00")} IST`;
    case "branch": return `If ${rulesSentence(s.rules, s.match)}`;
    case "call": return `Call the contact with ${name(n.agents, s.agentId)} (only between 9 am and 9 pm IST)`;
    case "whatsapp": return `Send WhatsApp template ${s.templateName} (${s.language})`;
    case "webhook": return `Send the result to ${name(n.webhooks, s.webhookId)}`;
    case "email": return `Email ${s.to === "admins" ? "the admins" : s.to === "managers" ? "admins and agent managers" : s.to === "everyone" ? "the whole team" : list(s.userIds.map(id => name(n.users, id)))}: "${s.subject}"`;
    case "tag": return s.action === "add" ? `Tag the contact "${s.tag}"` : `Remove the tag "${s.tag}"`;
    case "move_list": return `Move the contact to ${name(n.lists, s.listId)}`;
    case "mark_result": return `Mark the result ${s.actioned ? "actioned" : "not actioned"}${s.assignTo ? ` and assign it to ${name(n.users, s.assignTo)}` : ""}`;
  }
}

export function describeDefinition(d: Definition, n: Names = {}): string[] {
  const out = [triggerSentence(d.trigger, n) + (d.conditions ? `, and only if ${rulesSentence(d.conditions.rules, d.conditions.match)}` : "")];
  for (const s of d.steps) {
    out.push(stepSentence(s, n));
    if (s.type === "branch") { for (const x of s.then) out.push(`  then: ${stepSentence(x, n)}`); for (const x of s.else) out.push(`  otherwise: ${stepSentence(x, n)}`); }
  }
  return out;
}
export const triggerLabel = (t: Trigger["type"]) => TRIGGER_LABEL[t];
