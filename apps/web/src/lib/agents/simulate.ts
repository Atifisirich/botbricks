import { randomUUID } from "node:crypto";
import type { AgentSnapshot, ConversationResult } from "@botbricks/channels";
import { assertCanWrite, AppError } from "./schema";
import { getAgent, getVoiceProvider, type Ctx } from "./store";
import { isDisclosed } from "./schema";

export interface SimulationResult {
  providerNote: string; status: ConversationResult["status"]; durationSec: number; outcome?: string; summary?: string;
  turns: { role: "agent" | "user" | "system"; text: string; atSec: number }[];
  extracted: { key: string; label: string; value: string }[];
  disclosureOk: boolean;
}

const fmt = (v: unknown): string => v === null || v === undefined ? "-" : typeof v === "boolean" ? (v ? "Yes" : "No") : String(v);

/** Simulate a call for the SAVED agent on the mock provider. Nothing is stored or billed. */
export async function simulateCall(ctx: Ctx, agentId: string): Promise<SimulationResult> {
  assertCanWrite(ctx.role); // test calls are an editing tool; viewers are read-only
  const a = await getAgent(ctx.tenantId, agentId, ctx.branchIds);
  if (!a) throw new AppError("We could not find that agent.", "not_found");
  const snapshot: AgentSnapshot = {
    agentId: a.id, version: a.currentVersion, name: a.name, openingLine: a.config.openingLine, instructions: a.config.instructions, overview: a.config.overview, style: a.config.style, rules: a.config.rules, voiceTuning: a.config.voiceTuning, languageVoices: a.config.languageVoices, languages: a.config.languages,
    voiceId: a.config.voiceId, fields: a.fields.map(f => ({ ...f })), outcomes: a.config.outcomes, maxDurationSec: a.config.maxDurationSec,
    transferNumber: a.config.transferNumber, knowledge: [], voicemail: a.config.voicemail,
  };
  const provider = getVoiceProvider();
  // The mock sometimes simulates "no answer"; retry a few times so the test panel shows a real conversation.
  let result: ConversationResult | null = null;
  for (let i = 0; i < 6 && (!result || result.status !== "completed"); i++) {
    const { providerRef } = await provider.start({ tenantId: ctx.tenantId, conversationId: randomUUID(), to: "+919999999999", agent: snapshot, vars: {} });
    result = await provider.fetchResult(providerRef);
  }
  if (!result) throw new AppError("The test call could not be started. Please try again.");
  const t0 = new Date(result.startedAt).getTime();
  const labels = new Map(a.fields.map(f => [f.key, f.label]));
  return {
    providerNote: `Simulated on the ${provider.provider} provider. No real call was placed and nothing was billed.`,
    status: result.status, durationSec: result.usage.rawSeconds, outcome: result.outcome, summary: result.summary,
    turns: result.turns.map(t => ({ role: t.role, text: t.text, atSec: Math.round((new Date(t.at).getTime() - t0) / 1000) })),
    extracted: Object.entries(result.extracted).map(([key, value]) => ({ key, label: labels.get(key) ?? key, value: fmt(value) })),
    disclosureOk: isDisclosed(result.turns[0]?.text ?? ""),
  };
}
