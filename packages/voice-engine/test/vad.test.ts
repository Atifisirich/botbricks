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

describe("someone else talking in the room", () => {
  const quiet = (n: number, vad: TurnDetector) => Array.from({ length: n }, () => tone(50)).flatMap((f) => vad.push(f));
  it("is ignored once the person's own voice level is known", () => {
    const vad = new TurnDetector({ rate: RATE, nearFactor: 0.25 });
    quiet(50, vad);
    const first = [...speech(600, 8000).flatMap((f) => vad.push(f)), ...quiet(50, vad)];
    const end = first.find((e) => e.type === "speech_end");
    expect(end && end.type === "speech_end" && end.level).toBeGreaterThan(4000);
    vad.learnVoice((end as { level: number }).level);
    // A TV across the room: a voice, but far quieter than the person.
    const far = [...speech(800, 1200).flatMap((f) => vad.push(f)), ...quiet(50, vad)];
    expect(far.filter((e) => e.type === "speech_start")).toHaveLength(0);
    // The person again, a little softer than before: still heard.
    const again = [...speech(600, 5000).flatMap((f) => vad.push(f)), ...quiet(50, vad)];
    expect(again.map((e) => e.type)).toEqual(["speech_start", "speech_end"]);
  });
  it("is heard as before while the person's level is not known yet", () => {
    const vad = new TurnDetector({ rate: RATE, nearFactor: 0.25 });
    quiet(50, vad);
    const far = [...speech(800, 1200).flatMap((f) => vad.push(f)), ...quiet(50, vad)];
    expect(far.map((e) => e.type)).toEqual(["speech_start", "speech_end"]);
  });
});

describe("AI speech detector says it is not a voice", () => {
  it("a horn does not start speech, and is not learned as the background", () => {
    const vad = new TurnDetector({ rate: RATE });
    for (let i = 0; i < 50; i++) vad.push(tone(50));
    vad.voiceNow = false;
    const horn = Array.from({ length: 50 }, () => tone(9000)).flatMap((f) => vad.push(f));
    expect(horn).toHaveLength(0);
    vad.voiceNow = true;
    const words = speech(600, 6000).flatMap((f) => vad.push(f));
    expect(words.some((e) => e.type === "speech_start")).toBe(true);
  });
});

describe("watch-only mode", () => {
  it("lets a far voice through but counts that it would have been stopped", () => {
    const vad = new TurnDetector({ rate: RATE, nearFactor: 0.25, shadow: true });
    for (let i = 0; i < 50; i++) vad.push(tone(50));
    vad.learnVoice(8000);
    vad.voiceNow = false;
    const far = [...speech(800, 1200).flatMap((f) => vad.push(f)), ...Array.from({ length: 50 }, () => tone(50)).flatMap((f) => vad.push(f))];
    expect(far.map((e) => e.type)).toEqual(["speech_start", "speech_end"]);
    expect(vad.stats.blockedNear).toBeGreaterThan(0);
    expect(vad.stats.blockedAi).toBeGreaterThan(0);
    expect(vad.stats.utterances).toBe(1);
  });
});
