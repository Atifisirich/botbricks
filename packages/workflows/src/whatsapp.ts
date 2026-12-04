/**
 * The only way a workflow sends WhatsApp. The WhatsApp product (packages/channels, built in parallel) will export
 * `sendWhatsAppTemplate({ tenantId, to, templateName, language, variables })`; the runner in @botbricks/jobs picks it up
 * automatically when it exists (see `resolveWhatsAppSender`) and otherwise uses the recording mock below.
 */
export interface WhatsAppTemplateMessage {
  tenantId: string;
  /** E.164, e.g. +919876543210. */
  to: string;
  templateName: string;
  language: string;
  /** Template variables by position ("1", "2", ...) or name, placeholders already filled in. */
  variables: Record<string, string>;
}
export interface WhatsAppSendResult {
  /** sent = handed to WhatsApp (metered); recorded = no WhatsApp connection yet, intent stored only (not metered). */
  status: "sent" | "recorded";
  messageId?: string | null;
  note?: string;
}
export interface WhatsAppSender {
  readonly kind: "live" | "mock";
  send(m: WhatsAppTemplateMessage): Promise<WhatsAppSendResult>;
}

/** Records the intent and succeeds. Used until the WhatsApp channel is merged and enabled, and in tests. */
export class RecordingWhatsAppSender implements WhatsAppSender {
  readonly kind = "mock" as const;
  readonly sent: WhatsAppTemplateMessage[] = [];
  async send(m: WhatsAppTemplateMessage): Promise<WhatsAppSendResult> {
    this.sent.push(m);
    return { status: "recorded", messageId: null, note: "WhatsApp is not connected yet, so the message was recorded but not sent." };
  }
}

type SendFn = (m: WhatsAppTemplateMessage) => Promise<unknown>;
/** Wrap the channel package's `sendWhatsAppTemplate` (whatever it returns) as a live sender. */
export function liveWhatsAppSender(fn: SendFn): WhatsAppSender {
  return {
    kind: "live",
    async send(m) {
      const r = (await fn(m)) as { id?: unknown; messageId?: unknown; wamid?: unknown } | null | undefined;
      const id = r && typeof r === "object" ? (r.messageId ?? r.id ?? r.wamid ?? null) : null;
      return { status: "sent", messageId: id === null || id === undefined ? null : String(id) };
    },
  };
}

/**
 * Feature check: use the channel package's sender only when it is exported AND not switched off with WORKFLOWS_WHATSAPP=mock.
 * `channelsModule` is `import * as channels from "@botbricks/channels"` (looked up by name so this compiles before the merge).
 */
export function resolveWhatsAppSender(channelsModule: Record<string, unknown>, env: Record<string, string | undefined> = {}): WhatsAppSender {
  const fn = channelsModule["sendWhatsAppTemplate"];
  if (typeof fn === "function" && (env.WORKFLOWS_WHATSAPP ?? "auto").toLowerCase() !== "mock") return liveWhatsAppSender(fn as SendFn);
  return new RecordingWhatsAppSender();
}
