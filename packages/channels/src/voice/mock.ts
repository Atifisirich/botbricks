import type { AgentSnapshot, ConversationResult, FieldSpec, InboundEvent, StartRequest } from "../types";
import type { VoiceInfo, VoiceProvider } from "./provider";

/** Deterministic PRNG so demos/tests are reproducible. */
function rng(seed: string) { let h = 2166136261; for (const c of seed) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return () => ((h = Math.imul(h ^ (h >>> 15), 2246122517)) >>> 0) / 4294967296; }

function fakeValue(f: FieldSpec, r: () => number): unknown {
  switch (f.type) {
    case "yes_no": return r() > 0.4;
    case "choice": return f.options?.[Math.floor(r() * (f.options.length || 1))] ?? null;
    case "date": return new Date(Date.UTC(2026, 11, 8 + Math.floor(r() * 14))).toISOString().slice(0, 10);
    case "number": return Math.floor(r() * 5) + 1;
    case "rating": return Math.floor(r() * 5) + 1;
    default: return "Mock note from simulated call.";
  }
}

export class MockVoiceProvider implements VoiceProvider {
  readonly kind = "voice" as const; readonly provider = "mock";
  private calls = new Map<string, { req: StartRequest; startedAt: Date }>();
  async upsertAgent(a: AgentSnapshot) { return { providerAgentId: `mock_${a.agentId}_v${a.version}` }; }
  async deleteAgent() {}
  async listVoices(): Promise<VoiceInfo[]> {
    return [{ id: "mock-asha", name: "Asha (en/hi)", languages: ["en", "hi"] }, { id: "mock-ravi", name: "Ravi (te/en)", languages: ["te", "en"] }, { id: "mock-zara", name: "Zara (ur/hi)", languages: ["ur", "hi"] }];
  }
  async start(req: StartRequest) {
    const providerRef = `mock_${req.conversationId}`;
    this.calls.set(providerRef, { req, startedAt: new Date() });
    return { providerRef };
  }
  async handleWebhook(_h: Record<string, string>, raw: string): Promise<InboundEvent[]> {
    const b = JSON.parse(raw) as { id: string; ref: string; type: string };
    return [{ providerEventId: b.id, providerRef: b.ref, type: b.type, payload: b }];
  }
  async fetchResult(providerRef: string): Promise<ConversationResult> {
    const c = this.calls.get(providerRef); if (!c) throw new Error("unknown mock call " + providerRef);
    const r = rng(providerRef), { agent } = c.req;
    const roll = r();
    const started = c.startedAt, mk = (s: number) => new Date(started.getTime() + s * 1000).toISOString();
    if (roll < 0.15) return { providerRef, status: "no_answer", turns: [], extracted: {}, outcome: "No answer", usage: { unit: "minute", rawSeconds: 0, connected: false, providerCostPaise: 0 }, startedAt: mk(0), endedAt: mk(30) };
    const dur = 40 + Math.floor(r() * 140);
    const extracted: Record<string, unknown> = {}; for (const f of agent.fields) extracted[f.key] = fakeValue(f, r);
    const outcome = agent.outcomes[Math.floor(r() * agent.outcomes.length)] ?? "Completed";
    return {
      providerRef, status: "completed", outcome, sentiment: Math.round((r() * 2 - 0.5) * 100) / 100, summary: `Simulated call. Outcome: ${outcome}.`,
      turns: [{ role: "agent", text: agent.openingLine, at: mk(0) }, { role: "user", text: "Yes, tell me.", at: mk(6) }, { role: "agent", text: "Thank you, noted.", at: mk(dur - 5) }],
      extracted, usage: { unit: "minute", rawSeconds: dur, connected: true, providerCostPaise: Math.ceil(dur / 60) * 0 }, startedAt: mk(0), endedAt: mk(dur),
    };
  }
}
