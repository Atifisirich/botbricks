/** Pure WhatsApp conversation state machine. The engine (engine.ts) loads state from the DB, asks these functions, then acts. */
import { SERVICE_WINDOW_MS, isWhatsAppOptOut } from "@botbricks/channels";

/** A chat session closes after this much silence once the person has written at least once. */
export const IDLE_CLOSE_MINUTES = 30;
/** A session that is only our template (no reply yet) waits this long for a reply before it is closed and billed. */
export const TEMPLATE_ONLY_CLOSE_HOURS = 24;

export type Handover = "agent" | "human" | "requested";
export interface OpenSession { lastActivityAt: Date; hasInbound: boolean }

/** Free-form text may be sent only within 24 hours of the person's last message; outside it only approved templates. */
export function withinServiceWindow(lastInboundAt: Date | string | null | undefined, now = new Date()): boolean {
  if (!lastInboundAt) return false;
  const t = new Date(lastInboundAt).getTime();
  return Number.isFinite(t) && now.getTime() - t < SERVICE_WINDOW_MS && now.getTime() - t >= -60_000;
}

export function shouldClose(s: OpenSession, now = new Date(), idleMinutes = IDLE_CLOSE_MINUTES, templateOnlyHours = TEMPLATE_ONLY_CLOSE_HOURS): boolean {
  const idle = now.getTime() - new Date(s.lastActivityAt).getTime();
  return s.hasInbound ? idle >= idleMinutes * 60_000 : idle >= templateOnlyHours * 3_600_000;
}

export interface InboundState {
  tenantActive: boolean;
  /** products.launched for 'whatsapp' OR WHATSAPP_ENABLED=on */
  productOn: boolean;
  /** tenant has a non-expired 'whatsapp' entitlement */
  entitled: boolean;
  /** wallet spendable balance >= the minimum to start paid work */
  walletOk: boolean;
  /** the connection's agent, if it exists, is not archived and is enabled for WhatsApp */
  agentReady: boolean;
  onDnc: boolean;
  handover: Handover;
  open: OpenSession | null;
}
export type ReplyKind = "agent" | "opt_out_confirmation" | "none";
export interface InboundDecision { session: "continue" | "new"; optOut: boolean; reply: ReplyKind; reason: string }

/**
 * What to do with one inbound message:
 *  - session: continue the open conversation unless it is idle past the close rule (then the old one is closed and a new one opens);
 *  - opt-out words always win: number goes on the tenant DNC list, one confirmation is sent (not if already listed), the session closes;
 *  - otherwise the agent replies only if everything is in order; any "no" leaves the message in the Inbox for a person.
 */
export function decideInbound(s: InboundState, text: string, now = new Date()): InboundDecision {
  const session = s.open && !shouldClose(s.open, now) ? "continue" : "new";
  if (isWhatsAppOptOut(text)) return { session, optOut: true, reply: s.onDnc ? "none" : "opt_out_confirmation", reason: "opted out" };
  const no = (reason: string): InboundDecision => ({ session, optOut: false, reply: "none", reason });
  if (s.onDnc) return no("number is on the do-not-contact list");
  if (!s.tenantActive) return no("business account is not active");
  if (!s.productOn) return no("WhatsApp Agents is not switched on");
  if (!s.entitled) return no("no active WhatsApp plan");
  if (s.handover === "human") return no("a team member has taken over");
  if (s.handover === "requested") return no("waiting for a team member");
  if (!s.agentReady) return no("no agent is enabled for this number");
  if (!s.walletOk) return no("wallet balance too low");
  return { session, optOut: false, reply: "agent", reason: "ok" };
}

/** Delivery status only moves forward (a late "delivered" never overwrites "read"); "failed" always wins. */
const RANK: Record<string, number> = { queued: 0, sent: 1, delivered: 2, read: 3, failed: 9 };
export const statusAdvances = (from: string | null | undefined, to: string) => (RANK[to] ?? -1) > (RANK[from ?? ""] ?? -1);
