import { speakableNames } from "./prompt";
import { z } from "zod";
import type { CallContext } from "@botbricks/channels";

const field = z.object({ key: z.string(), label: z.string(), type: z.enum(["yes_no", "choice", "date", "number", "rating", "text"]), options: z.array(z.string()).optional(), required: z.boolean().optional(), proof: z.boolean().optional() });
const cond = z.object({ field: z.string(), is: z.array(z.string()).optional(), atMost: z.number().optional(), atLeast: z.number().optional(), yes: z.boolean().optional(), filled: z.boolean().optional(), empty: z.boolean().optional() });
const resultLogic = z.object({ keep: z.array(z.string()), rules: z.array(z.object({ result: z.string(), all: z.array(cond), why: z.string().optional() })), fallback: z.string().optional(), alert: z.array(z.string()).optional() });
const resultRule = z.object({ group: z.enum(["act", "closed"]), when: z.string(), notWhen: z.string().optional(), proof: z.boolean() });
const tuning = z.object({ pace: z.number().optional(), volume: z.number().optional(), pitch: z.number().optional(), expressiveness: z.number().optional(), streaming: z.boolean().optional(), smartTurns: z.boolean().optional() }).optional();
export const previewSchema = z.object({ text: z.string().min(1).max(300), language: z.string().min(2).max(3), speaker: z.string().max(200), tune: tuning, phone: z.boolean().optional() });
export const callContextSchema = z.object({
  tenantId: z.string().min(1), conversationId: z.string().min(1).max(128), to: z.string(), fromNumber: z.string().optional(),
  vars: z.record(z.string()).transform(speakableNames), businessName: z.string(), recording: z.boolean(), browser: z.boolean().optional(),
  agent: z.object({
    agentId: z.string(), version: z.number(), name: z.string(), openingLine: z.string(), instructions: z.string(), overview: z.string().optional(), style: z.string().optional(), rules: z.string().optional(),
    voiceTuning: tuning, languageVoices: z.record(z.string(), z.string()).optional(), languages: z.array(z.string()).min(1),
    voiceId: z.string().optional(), fields: z.array(field), outcomes: z.array(z.string()), resultRules: z.record(z.string(), resultRule).optional(), resultLogic: resultLogic.optional(), maxDurationSec: z.number().int().min(10).max(3600), noiseCancellation: z.number().int().min(60).max(100).optional(), krisp: z.boolean().optional(), llm: z.string().max(60).optional(),
    transferNumber: z.string().optional(), knowledge: z.array(z.string()), voicemail: z.enum(["hangup", "hangup_and_retry", "leave_message"]),
  }),
});

export interface CallEntry {
  ctx: CallContext; registeredAt: number; plivoCallId?: string;
  recordingUrl?: string; finalized: boolean; seenEvents: Set<string>;
  opening?: Promise<{ audio: Uint8Array; speaker: string }>;
}

/**
 * In-memory registry of calls the BotBricks side has announced (POST /internal/calls). Single-container by design:
 * if the process restarts, in-flight calls lose context, the answer URL 404s and the call fails (result status "failed").
 * Entries expire after ttlMs; finalised entries are kept for dedupe until expiry.
 */
export class CallRegistry {
  private m = new Map<string, CallEntry>();
  private byCallId = new Map<string, string>();
  constructor(private ttlMs = 6 * 3600_000, private now: () => number = Date.now) {}
  register(ctx: CallContext): CallEntry {
    this.prune();
    const existing = this.m.get(ctx.conversationId);
    if (existing && !existing.finalized) { existing.ctx = ctx; return existing; }
    const e: CallEntry = { ctx, registeredAt: this.now(), finalized: false, seenEvents: new Set() };
    this.m.set(ctx.conversationId, e); return e;
  }
  get(id: string): CallEntry | undefined { this.prune(); return this.m.get(id); }
  bindCallId(callId: string, conversationId: string) { this.byCallId.set(callId, conversationId); const e = this.m.get(conversationId); if (e) e.plivoCallId = callId; }
  byPlivoCallId(callId: string): CallEntry | undefined { const id = this.byCallId.get(callId); return id ? this.get(id) : undefined; }
  private prune() {
    const cut = this.now() - this.ttlMs;
    for (const [k, v] of this.m) if (v.registeredAt < cut) { this.m.delete(k); if (v.plivoCallId) this.byCallId.delete(v.plivoCallId); }
  }
}
