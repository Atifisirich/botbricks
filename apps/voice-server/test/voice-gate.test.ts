import { describe, expect, it } from "vitest";
import { loadSpeechModel } from "../src/voice-gate";

describe("AI speech detector (Silero)", () => {
  it("loads and calls hiss and a steady hum not a voice", async () => {
    const model = await loadSpeechModel();
    for (const make of [() => Math.round((Math.random() * 2 - 1) * 3000), (i: number) => Math.round(Math.sin(i / 5) * 8000)]) {
      const s = model.open() as ReturnType<typeof model.open> & { settled(): Promise<void>; score: number };
      const pcm = new Int16Array(16000); for (let i = 0; i < pcm.length; i++) pcm[i] = make(i);
      for (let i = 0; i < pcm.length; i += 320) s.push(pcm.subarray(i, i + 320));
      await s.settled();
      expect(s.voice).toBe(false);
      expect(s.score).toBeLessThan(0.35);
    }
  });
});
