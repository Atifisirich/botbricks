import { describe, expect, it } from "vitest";
import { TurnDetector } from "../src/vad";

const RATE = 8000, FRAME = RATE / 50;
const tone = (amp: number) => { const f = new Int16Array(FRAME); for (let i = 0; i < FRAME; i++) f[i] = Math.round(amp * Math.sin(i / 3)); return f; };
/** Speech-like: loud syllables with short dips between them. */
const speech = (ms: number, amp = 6000, under = 0) => { const out: Int16Array[] = []; for (let t = 0; t < ms; t += 20) out.push(tone((t / 20) % 6 === 5 ? under : amp)); return out; };

describe("steady background noise", () => {
  it("is learned as background, not taken as endless speech", () => {
    const vad = new TurnDetector({ rate: RATE });
    const events = [];
    for (let i = 0; i < 300; i++) events.push(...vad.push(tone(800))); // 6 s of steady hum above the threshold
    const started = events.filter((e) => e.type === "speech_start").length;
    const ended = events.filter((e) => e.type === "speech_end" || e.type === "noise").length;
    expect(started).toBe(ended); // whatever it first took for speech has ended
    expect(vad.speaking).toBe(false);
  });
  it("still hears a person speaking over that background", () => {
    const vad = new TurnDetector({ rate: RATE });
    for (let i = 0; i < 300; i++) vad.push(tone(800));
    const events = speech(1000, 8000, 800).flatMap((f) => vad.push(f));
    expect(events.some((e) => e.type === "speech_start")).toBe(true);
    const after = Array.from({ length: 50 }, () => tone(800)).flatMap((f) => vad.push(f));
    expect(after.some((e) => e.type === "speech_end")).toBe(true);
  });
  it("leaves a quiet line as before", () => {
    const vad = new TurnDetector({ rate: RATE });
    for (let i = 0; i < 100; i++) vad.push(tone(50));
    const events = [...speech(600).flatMap((f) => vad.push(f)), ...Array.from({ length: 50 }, () => tone(50)).flatMap((f) => vad.push(f))];
    expect(events.map((e) => e.type)).toEqual(["speech_start", "speech_end"]);
  });
});
