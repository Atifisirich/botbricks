/**
 * Starter templates (match the examples on the AI Workflows product page). They are drafts: ids the tenant must choose
 * (agent, webhook) are left empty, and publishing validates them like any other workflow.
 */
export interface WorkflowTemplate { key: string; name: string; description: string; definition: Record<string, unknown> }

export const WORKFLOW_TEMPLATES: readonly WorkflowTemplate[] = [
  {
    key: "promise_to_pay_whatsapp",
    name: "Promised to pay: send the payment link next morning",
    description: "When a parent or customer says they will pay, send your payment-link WhatsApp template at 9 am the next day and tag them.",
    definition: {
      schemaVersion: 1,
      trigger: { type: "conversation.completed", agentIds: [], campaignIds: [], channels: [], statuses: ["completed"], outcomes: [], fields: [{ field: "extracted.will_pay", op: "eq", value: "yes" }] },
      steps: [
        { id: "wait_morning", type: "wait", mode: "next_day_at", time: "09:00" },
        { id: "send_link", type: "whatsapp", templateName: "payment_link", language: "en", variables: { "1": "{{contact.name}}" } },
        { id: "tag_promised", type: "tag", action: "add", tag: "promised_to_pay" },
      ],
    },
  },
  {
    key: "not_answered_twice_email",
    name: "Not answered twice: email the front desk",
    description: "When a call goes unanswered for the second time, email your admins so someone can follow up by hand.",
    definition: {
      schemaVersion: 1,
      trigger: { type: "conversation.completed", agentIds: [], campaignIds: [], channels: ["voice"], statuses: ["no_answer"], outcomes: [], fields: [{ field: "contact.no_answer_count", op: "gte", value: 2 }] },
      steps: [
        { id: "email_desk", type: "email", to: "admins", userIds: [], subject: "Could not reach {{contact.name}}", message: "We called {{contact.name}} ({{contact.phone}}) twice and nobody answered. Please follow up by hand." },
        { id: "tag_unreachable", type: "tag", action: "add", tag: "unreachable" },
      ],
    },
  },
  {
    key: "push_results_webhook",
    name: "Any result: push it to my system",
    description: "Every finished call is sent to your own system through a signed webhook (set one up in Settings, Integrations).",
    definition: {
      schemaVersion: 1,
      trigger: { type: "conversation.completed", agentIds: [], campaignIds: [], channels: [], statuses: [], outcomes: [], fields: [] },
      steps: [{ id: "push", type: "webhook", webhookId: "" }],
    },
  },
  {
    key: "callback_next_day",
    name: "Asked for a callback: call again tomorrow",
    description: "When someone asks to be called back, call them again at 11 am the next day with the agent you choose.",
    definition: {
      schemaVersion: 1,
      trigger: { type: "conversation.completed", agentIds: [], campaignIds: [], channels: ["voice"], statuses: ["completed"], outcomes: [], fields: [{ field: "outcome", op: "contains", value: "callback" }] },
      steps: [
        { id: "wait_tomorrow", type: "wait", mode: "next_day_at", time: "11:00" },
        { id: "call_back", type: "call", agentId: "" },
      ],
    },
  },
];
export const templateByKey = (k: string) => WORKFLOW_TEMPLATES.find(t => t.key === k);
