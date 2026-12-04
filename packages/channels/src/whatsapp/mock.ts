/**
 * Mock WhatsApp provider ("whatsapp_mock") for local dev, demos and tests. No network: sends go to an in-memory outbox,
 * templates come from a fixed list, and webhooks use the same Meta body shape as the real Cloud API (so the same parser runs).
 */
import { randomUUID } from "node:crypto";
import type { ConversationResult, InboundEvent, StartRequest } from "../types";
import { countVariables, parseWebhook, signBody, verifySignature, type SendResult, type WaConnection, type WaEvent, type WaTemplateInfo, type WhatsAppAdapter } from "./cloud";

export const MOCK_WHATSAPP_SECRET = "mock-whatsapp-app-secret";
export interface MockOutboxItem { id: string; phoneNumberId: string; to: string; type: "text" | "template"; body: string; template?: { name: string; language: string; variables: string[] }; at: string }

export const MOCK_TEMPLATES: WaTemplateInfo[] = [
  { name: "hello_world", language: "en_US", status: "APPROVED", category: "UTILITY", body: "Hello World! This is an automated assistant.", variableCount: 0 },
  { name: "fee_reminder", language: "en", status: "APPROVED", category: "UTILITY", body: "Hello {{1}}, this is an automated assistant from {{2}}. A fee of {{3}} is due. Reply here if you have questions.", variableCount: 3 },
  { name: "admission_followup", language: "en", status: "APPROVED", category: "MARKETING", body: "Hi {{1}}, thank you for your interest in {{2}}. Would you like to book a campus visit? Reply YES or ask us anything.", variableCount: 2 },
  { name: "ptm_reminder_hi", language: "hi", status: "PENDING", category: "UTILITY", body: "नमस्ते {{1}}, PTM {{2}} को है।", variableCount: 2 },
];

export class MockWhatsAppAdapter implements WhatsAppAdapter {
  readonly kind = "whatsapp" as const; readonly provider: string = "whatsapp_mock";
  readonly outbox: MockOutboxItem[] = [];
  /** Numbers that make sends fail (to exercise error paths in tests). */
  readonly failFor = new Set<string>();
  constructor(private secret = MOCK_WHATSAPP_SECRET) {}

  private push(conn: WaConnection, to: string, item: Omit<MockOutboxItem, "id" | "phoneNumberId" | "to" | "at">): SendResult {
    if (this.failFor.has(to)) throw Object.assign(new Error(`mock: send to ${to} failed`), { name: "WhatsAppSendError", status: 400 });
    const id = `wamid.mock.${randomUUID()}`;
    this.outbox.push({ id, phoneNumberId: conn.phoneNumberId, to, at: new Date().toISOString(), ...item });
    if (this.outbox.length > 500) this.outbox.splice(0, this.outbox.length - 500);
    return { messageId: id };
  }
  async sendText(conn: WaConnection, to: string, body: string) { return this.push(conn, to, { type: "text", body }); }
  async sendTemplate(conn: WaConnection, to: string, name: string, language: string, variables: string[] = []) {
    const t = MOCK_TEMPLATES.find(x => x.name === name);
    const body = t ? t.body.replace(/\{\{\s*(\d+)\s*\}\}/g, (_, n: string) => variables[Number(n) - 1] ?? "") : `[template ${name}]`;
    return this.push(conn, to, { type: "template", body, template: { name, language, variables } });
  }
  async listTemplates(): Promise<WaTemplateInfo[]> { return MOCK_TEMPLATES.map(t => ({ ...t, variableCount: countVariables(t.body) })); }
  parse(headers: Record<string, string | string[] | undefined>, rawBody: string): WaEvent[] {
    if (!verifySignature(this.secret, headers, rawBody)) throw new Error("invalid webhook signature");
    return parseWebhook(rawBody);
  }
  /** Signed headers for a body, as Meta would send them (tests / "simulate incoming message"). */
  sign(rawBody: string) { return { "x-hub-signature-256": signBody(this.secret, rawBody) }; }

  async start(req: StartRequest) {
    const r = await this.sendTemplate({ phoneNumberId: req.fromNumber ?? "mock", accessToken: "" }, req.to, req.vars.template ?? "hello_world", req.vars.language ?? "en");
    return { providerRef: r.messageId };
  }
  async handleWebhook(headers: Record<string, string>, raw: string): Promise<InboundEvent[]> {
    return this.parse(headers, raw).map(e => ({ providerEventId: e.wamid, providerRef: e.kind === "message" ? e.from : e.recipient, type: e.kind, payload: e }));
  }
  async fetchResult(providerRef: string): Promise<ConversationResult> {
    const now = new Date().toISOString();
    const turns = this.outbox.filter(o => o.to === providerRef).map(o => ({ role: "agent" as const, text: o.body, at: o.at }));
    return { providerRef, status: "completed", turns, extracted: {}, usage: { unit: "conversation", rawSeconds: 0, connected: true, providerCostPaise: 0 }, startedAt: turns[0]?.at ?? now, endedAt: now };
  }
}

/** Build a Meta-shaped inbound webhook body (one text message). */
export function mockInboundBody(o: { phoneNumberId: string; from: string; text: string; wamid?: string; name?: string; at?: Date }): string {
  const wa = o.from.replace(/^\+/, "");
  return JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "mock-waba", changes: [{ field: "messages", value: {
    messaging_product: "whatsapp", metadata: { display_phone_number: "910000000000", phone_number_id: o.phoneNumberId },
    contacts: [{ profile: { name: o.name ?? "Mock User" }, wa_id: wa }],
    messages: [{ from: wa, id: o.wamid ?? `wamid.in.${randomUUID()}`, timestamp: String(Math.floor((o.at ?? new Date()).getTime() / 1000)), type: "text", text: { body: o.text } }],
  } }] }] });
}
/** Build a Meta-shaped status webhook body. */
export function mockStatusBody(o: { phoneNumberId: string; to: string; wamid: string; status: string; errorTitle?: string }): string {
  return JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "mock-waba", changes: [{ field: "messages", value: {
    messaging_product: "whatsapp", metadata: { display_phone_number: "910000000000", phone_number_id: o.phoneNumberId },
    statuses: [{ id: o.wamid, status: o.status, timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: o.to.replace(/^\+/, ""), ...(o.errorTitle ? { errors: [{ code: 131026, title: o.errorTitle }] } : {}) }],
  } }] }] });
}
