import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SttStreamProvider, SttStreamSession, TtsStreamHandlers, TtsStreamProvider } from "@botbricks/voice-engine";
import { CallEngine } from "../src/engine";
import { ctx, fakes, feed, transport } from "./helpers";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);
async function say(engine: CallEngine) { feed(engine, "speech", 400); feed(engine, "silence", 800); await tick(50); }

/** A live voice that answers every flush with one second of audio per sentence pushed. */
function fakeStream(mode: "ok" | "fail" | "break" = "ok") {
  const log = { texts: [] as string[], sessions: 0, flushes: 0, closed: 0 };
  const provider: TtsStreamProvider = {
    open(_o, h: TtsStreamHandlers) {
      log.sessions++;
      let owed = 0, finishing = false;
      const speak = () => { while (owed > 0) { owed--; h.audio(new Uint8Array(32000).fill(1)); } if (finishing && mode === "ok") setTimeout(() => h.done(), 50); };
      if (mode === "fail") setTimeout(() => h.fail(new Error("no connection")), 20);
      return {
        push(t) { if (mode === "fail") return; log.texts.push(t); owed++; },
        flush() { log.flushes++; if (mode !== "fail") speak(); },
        finish() { finishing = true; if (mode === "break") { speak(); setTimeout(() => h.fail(new Error("dropped")), 120); } else if (mode === "ok") speak(); },
        close() { log.closed++; },
      };
    },
  };
  return { provider, log };
}

const live = { languageVoices: { en: "simran_en_conversation" }, voiceTuning: { streaming: true } };
function make(opts: Parameters<typeof fakes>[0] = {}, over: Parameters<typeof ctx>[0] = live, stream = fakeStream()) {
  const f = fakes(opts), t = transport();
  f.providers.ttsStream = stream.provider;
  const engine = new CallEngine({ ctx: ctx(over), providers: f.providers, transport: t });
  return { f, t, engine, stream };
}

describe("live voice", () => {
  it("speaks the reply over one connection and remembers it", async () => {
    const { f, t, engine, stream } = make({ replies: ["Great! The test is on Sunday. Would that be okay?"] });
    void engine.start(); await tick(800); // the opening (made the ordinary way)
    const opening = f.spoken.length;
    await say(engine); t.frames.length = 0; await tick(3000);
    expect(stream.log.sessions).toBe(1);
    expect(stream.log.texts).toEqual(["Great!", "The test is on Sunday.", "Would that be okay?"]);
    expect(stream.log.flushes).toBe(0); // continuous: no sentence is sent off on its own
    expect(f.spoken.length).toBe(opening); // no sentence-by-sentence voice for the reply
    expect(t.frames.length).toBeGreaterThan(100);
    const last = engine.transcript.filter((x) => x.role === "agent").pop()!;
    expect(last.text).toBe("Great! The test is on Sunday. Would that be okay?");
  });
  it("is not used unless the agent has it switched on", async () => {
    const { f, engine, stream } = make({ replies: ["Fine."] }, {});
    void engine.start(); await tick(800); await say(engine); await tick(500);
    expect(stream.log.sessions).toBe(0);
    expect(f.spoken.some((s) => s === "Fine.")).toBe(true);
  });
  it("remembers only what she got through when she is cut off", async () => {
    const reply = "The test is on Sunday at ten in the morning. I can send you the link on WhatsApp. Would that be okay with you?";
    const { t, engine } = make({ replies: [reply] });
    void engine.start(); await tick(800); await say(engine); await tick(1000);
    feed(engine, "speech", 400); await tick(10);
    expect(t.clears).toBeGreaterThanOrEqual(1);
    const said = engine.transcript.filter((x) => x.role === "agent").pop()!.text;
    expect(said.endsWith("…")).toBe(true);
    expect(said.length).toBeLessThan(reply.length);
    expect(reply.startsWith(said.slice(0, 10))).toBe(true);
  });
  it("falls back to the ordinary voice if the live one cannot connect", async () => {
    const { f, t, engine } = make({ replies: ["Thank you. When will you pay?"] }, live, fakeStream("fail"));
    void engine.start(); await tick(800); await say(engine); t.frames.length = 0; await tick(3000);
    expect(f.spoken).toContain("Thank you.");
    expect(f.spoken).toContain("When will you pay?");
    expect(t.frames.length).toBeGreaterThan(5);
    expect(engine.transcript.filter((x) => x.role === "agent").pop()!.text).toBe("Thank you. When will you pay?");
  });
  it("finishes the reply the ordinary way if the live voice breaks half way", async () => {
    const { f, engine } = make({ replies: ["Thank you very much. When will you pay the fee?"] }, live, fakeStream("break"));
    void engine.start(); await tick(800); await say(engine); await tick(4000);
    expect(f.spoken.join(" ")).toContain("When will you pay the fee?");
  });
});

describe("smart turns", () => {
  const both = { languageVoices: { en: "simran_en_conversation" }, voiceTuning: { streaming: true, smartTurns: true } };
  const smart = { languageVoices: { en: "simran_en_conversation" }, voiceTuning: { smartTurns: true } };
  it("waits through a pause when the person has plainly not finished", async () => {
    const { f, engine } = make({ texts: ["My son is in"], replies: ["Which class?"] }, smart);
    void engine.start(); await tick(800); await say(engine);
    await tick(500);
    expect(f.chatCalls.length).toBe(0);
    await tick(600);
    expect(f.chatCalls.length).toBe(1);
  });
  it("answers at once when the thought is whole", async () => {
    const { f, engine } = make({ texts: ["Fourth class."], replies: ["Good."] }, smart);
    void engine.start(); await tick(800); await say(engine); await tick(300);
    expect(f.chatCalls.length).toBe(1);
  });
  it("answers both parts together if the person carries on", async () => {
    const { f, engine } = make({ texts: ["My son is in", "fourth class."], replies: ["Great."] }, smart);
    void engine.start(); await tick(800); await say(engine); await tick(400);
    await say(engine); await tick(300);
    expect(f.chatCalls.length).toBe(1);
    expect(f.chatCalls[0]!.at(-1)!.content).toContain("My son is in fourth class.");
  });
  it("lets her carry on through a hmm, and stops for real words", async () => {
    const reply = "The test is on Sunday at ten in the morning. I can send you the link on WhatsApp. Would that be okay with you?";
    const a = make({ texts: ["Yes", "Hmm."], replies: [reply] }, both);
    void a.engine.start(); await tick(800); await say(a.engine); await tick(600);
    feed(a.engine, "speech", 400); feed(a.engine, "silence", 800); await tick(100);
    expect(a.t.clears).toBe(0);
    const before = a.t.frames.length;
    await tick(1000);
    expect(a.t.frames.length).toBeGreaterThan(before + 20); // she carried on
    const b = make({ texts: ["Yes", "Wait, which school is this?"], replies: [reply, "It is Sloka."] }, both);
    void b.engine.start(); await tick(800); await say(b.engine); await tick(600);
    feed(b.engine, "speech", 400); feed(b.engine, "silence", 800); await tick(100);
    expect(b.t.clears).toBeGreaterThanOrEqual(1);
  });
  it("is off unless the agent has it switched on", async () => {
    const { f, engine } = make({ texts: ["My son is in"], replies: ["Which class?"] }, {});
    void engine.start(); await tick(800); await say(engine); await tick(300);
    expect(f.chatCalls.length).toBe(1);
  });
});

/** A live listener that returns a fixed answer (or nothing, as if the connection failed). */
function fakeListener(answer: string | undefined | "silence") {
  const log = { opens: 0, frames: 0, closed: 0, partial: undefined as ((t: string) => void) | undefined, hints: [] as string[][], lang: [] as string[] };
  const provider: SttStreamProvider = {
    open(o, h) {
      log.opens++; log.hints.push(o.hints ?? []); log.lang.push(o.language); log.partial = h.partial;
      const session: SttStreamSession = { send: (p) => { log.frames += p.length / 320; }, finish: async () => (answer === undefined ? undefined : { text: answer === "silence" ? "" : answer, language: "en-IN" }), close: () => { log.closed++; } };
      return session;
    },
  };
  return { provider, log };
}
const hear = { languageVoices: { en: "simran_en_conversation" }, voiceTuning: { streaming: true } };
function makeHearing(answer: string | undefined, opts: Parameters<typeof fakes>[0] = {}, over: Parameters<typeof ctx>[0] = hear) {
  const f = fakes(opts), t = transport(), listener = fakeListener(answer), stream = fakeStream();
  f.providers.sttStream = listener.provider; f.providers.ttsStream = stream.provider;
  const engine = new CallEngine({ ctx: ctx(over), providers: f.providers, transport: t });
  return { f, t, engine, listener };
}

describe("live listening", () => {
  it("uses the words from the live listener and never uploads the recording", async () => {
    const { f, engine, listener } = makeHearing("I will pay on Monday", { replies: ["Thank you."] });
    void engine.start(); await tick(800); await say(engine); await tick(300);
    expect(listener.log.opens).toBe(1);
    expect(listener.log.frames).toBeGreaterThanOrEqual(20); // the speech, from its very start
    expect(f.heard).toBe(0);
    expect(f.chatCalls.length).toBeGreaterThanOrEqual(1);
    expect(engine.transcript.find((x) => x.role === "user")!.text).toBe("I will pay on Monday");
  });
  it("tells the listener the names to expect", async () => {
    const { engine, listener } = makeHearing("yes");
    void engine.start(); await tick(800); await say(engine);
    expect(listener.log.hints[0]).toContain("Sunrise School");
    expect(listener.log.lang[0]).toBe("en-IN");
  });
  it("falls back to the ordinary way when the live listener gives nothing", async () => {
    const { f, engine } = makeHearing(undefined, { texts: ["I will pay on Monday"], replies: ["Thank you."] });
    void engine.start(); await tick(800); await say(engine); await tick(300);
    expect(f.heard).toBe(1);
    expect(f.chatCalls.length).toBeGreaterThanOrEqual(1);
  });
  it("does not keep trying a live listener that has failed twice", async () => {
    const { engine, listener } = makeHearing(undefined, { texts: ["one", "two", "three"] });
    void engine.start(); await tick(800);
    for (let i = 0; i < 3; i++) { await say(engine); await tick(2000); }
    expect(listener.log.opens).toBe(2);
  });
  it("is not used unless the agent has it switched on", async () => {
    const { f, engine, listener } = makeHearing("yes", {}, { languageVoices: { en: "simran_en_conversation" } });
    void engine.start(); await tick(800); await say(engine); await tick(300);
    expect(listener.log.opens).toBe(0);
    expect(f.heard).toBe(1);
  });
  it("stops the agent as soon as real words are heard over her, and not for a hmm", async () => {
    const reply = "The test is on Sunday at ten in the morning. I can send you the link on WhatsApp. Would that be okay with you?";
    const both = { languageVoices: { en: "simran_en_conversation" }, voiceTuning: { streaming: true, smartTurns: true } };
    const a = makeHearing("Yes", { replies: [reply] }, both);
    void a.engine.start(); await tick(800); await say(a.engine); await tick(600);
    feed(a.engine, "speech", 400); await tick(10);
    a.listener.log.partial!("hmm");
    expect(a.t.clears).toBe(0);
    a.listener.log.partial!("wait which school is");
    expect(a.t.clears).toBeGreaterThanOrEqual(1); // stopped before they had even finished the sentence
  });
});

describe("a language the person asked for", () => {
  it("stays after an English answer, until they ask for another", async () => {
    const { f, engine } = make({ texts: ["Telugulo matladandi madam.", "They are second class.", "Okay, speak in English please."], replies: ["సరేనండి."] }, { languages: ["en", "hi", "te"] });
    void engine.start(); await tick(800);
    const last = () => f.chatCalls.at(-1)!.at(-1)!.content;
    await say(engine); await tick(1500); expect(last()).toContain("(Reply in Telugu.)");
    await say(engine); await tick(1500); expect(last()).toContain("(Reply in Telugu.)");
    await say(engine); await tick(1500); expect(last()).toContain("(Reply in English.)");
  });
});

describe("a chosen language follows a clear change", () => {
  const scripted = (f: ReturnType<typeof fakes>, lines: [string, string][]) => {
    let i = 0;
    f.providers.stt.transcribe = async () => { const [text, language] = lines[Math.min(i++, lines.length - 1)]!; return { text, language }; };
  };
  it("switches to Hindi when someone else takes the phone and speaks Hindi, but not for a mixed reply", async () => {
    const { f, engine } = make({ replies: ["సరే అండి."] }, { languages: ["en", "hi", "te"] });
    scripted(f, [["Telugulo matladandi madam.", "en-IN"], ["They are second class.", "en-IN"], ["Okay, send చేయండి.", "te-IN"], ["मैं उसका पापा बोल रहा हूँ, बताइए क्या बात है", "hi-IN"]]);
    void engine.start(); await tick(800);
    const last = () => f.chatCalls.at(-1)!.at(-1)!.content;
    await say(engine); await tick(1500); expect(last()).toContain("(Reply in Telugu.)");
    await say(engine); await tick(1500); expect(last()).toContain("(Reply in Telugu.)");
    await say(engine); await tick(1500); expect(last()).toContain("(Reply in Telugu.)");
    await say(engine); await tick(1500); expect(last()).toContain("(Reply in Hindi.)");
  });
  it("stays in Telugu, reached by speaking it, through short English-looking replies (10 Dec call)", async () => {
    const { f, engine } = make({ replies: ["సరే అండి."] }, { languages: ["en", "hi", "te"] });
    scripted(f, [["Kaadu kaadu, artham avvaledu naaku.", "en-IN"], ["And vaallu 4th class.", "en-IN"], ["Ha sare.", "en-IN"], ["Aa okay andi.", "en-IN"], ["Naa peru Atif Khan.", "en-IN"]]);
    void engine.start(); await tick(800);
    const last = () => f.chatCalls.at(-1)!.at(-1)!.content;
    for (let i = 0; i < 5; i++) { await say(engine); await tick(1500); expect(last()).toContain("(Reply in Telugu.)"); }
  });
  it("answers in Hindi when the first reply is just 'Boliye' (Tukkuguda, 10 Dec)", async () => {
    const { f, engine } = make({ replies: ["Ji."] }, { languages: ["en", "hi", "te"] });
    scripted(f, [["Boliye.", "en-IN"]]);
    void engine.start(); await tick(800);
    await say(engine); await tick(1500);
    expect(f.chatCalls.at(-1)!.at(-1)!.content).toContain("(Reply in Hindi.)");
  });
  it("goes back to English for a long plain-English reply", async () => {
    const { f, engine } = make({ replies: ["సరే అండి."] }, { languages: ["en", "hi", "te"] });
    scripted(f, [["Telugulo matladandi madam.", "en-IN"], ["Sorry, actually my wife handles all the school things, I am not sure", "en-IN"]]);
    void engine.start(); await tick(800);
    const last = () => f.chatCalls.at(-1)!.at(-1)!.content;
    await say(engine); await tick(1500); expect(last()).toContain("(Reply in Telugu.)");
    await say(engine); await tick(1500); expect(last()).toContain("(Reply in English.)");
  });
});

describe("hearing a chosen language", () => {
  it("listens in Telugu once the person has asked for it, and tells the AI how romanised Telugu reads", async () => {
    const { f, engine } = make({ texts: ["Telugulo matladandi madam.", "Vinale madam, cheppandi."], replies: ["సరే అండి."] }, { languages: ["en", "hi", "te"] });
    const asked: string[] = [];
    const base = f.providers.stt.transcribe.bind(f.providers.stt);
    f.providers.stt.transcribe = (pcm, rate, opts, signal) => { asked.push(opts.language); return base(pcm, rate, opts, signal); };
    void engine.start(); await tick(800);
    await say(engine); await tick(1500);
    await say(engine); await tick(1500);
    // Still listens for any language; Telugu that came out in English letters is heard again in Telugu.
    expect(asked).toEqual(["unknown", "unknown", "te-IN"]);
    const system = f.chatCalls[0]![0]!.content;
    expect(system).toContain("vinale / vinaledu = I have not heard");
    expect(system).toContain("never translate them word for word");
  });
});
