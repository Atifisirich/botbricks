import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TtsStreamHandlers, TtsStreamProvider } from "@botbricks/voice-engine";
import { CallEngine } from "../src/engine";
import { scriptLanguage } from "../src/language";
import { ctx, fakes, feed, transport } from "./helpers";

/**
 * 16 Dec call (Abhiram, Cartesia "Bhavani" for every language): the call had moved to English, the model still wrote Telugu,
 * and the voice was told the Telugu was English, so "మన్నెగూడ" came out as "Manne good" with English intonation.
 */
describe("a sentence is spoken in the language it is written in", () => {
  const all = ["te", "en", "hi"];
  it("reads the letters, not the call's language", () => {
    expect(scriptLanguage("ఈ టెస్ట్ మన్నెగూడ, తుక్కుగూడ ఈ రెండు క్యాంపస్ లలో మాత్రమే ఉంటుంది అండి.", all, "en")).toBe("te");
    expect(scriptLanguage("Toppers కి ట్యూషన్ ఫీ మీద scholarship వస్తుంది అండి.", all, "en")).toBe("te");
    expect(scriptLanguage("Sure, I can speak in English.", all, "te")).toBe("en");
    expect(scriptLanguage("आपका बच्चा किस क्लास में है?", all, "en")).toBe("hi");
  });
  it("keeps the call's language when the agent has no such language", () => {
    expect(scriptLanguage("Sure, I can help.", ["te", "hi"], "te")).toBe("te");
    expect(scriptLanguage("ఈ టెస్ట్ ఉంటుంది.", ["en", "hi"], "en")).toBe("en");
    expect(scriptLanguage("10:30", all, "te")).toBe("te");
  });
});

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);
async function say(engine: CallEngine) { feed(engine, "speech", 400); feed(engine, "silence", 800); await tick(50); }

function stream() {
  const log = { sessions: [] as { language: string; texts: string[] }[], closed: 0 };
  const provider: TtsStreamProvider = {
    open(o, h: TtsStreamHandlers) {
      const s = { language: o.language, texts: [] as string[] };
      log.sessions.push(s);
      let owed = 0;
      return {
        push(t) { s.texts.push(t); owed++; },
        flush() { /* continuous */ },
        finish() { while (owed > 0) { owed--; h.audio(new Uint8Array(32000).fill(1)); } setTimeout(() => h.done(), 50); },
        close() { log.closed++; },
      };
    },
  };
  return { provider, log };
}

function make(replies: string[], texts: string[], streaming: boolean) {
  const f = fakes({ replies, texts });
  const said: { text: string; language: string }[] = [];
  const plain = f.providers.tts.synthesize;
  f.providers.tts.synthesize = (text, o, signal) => { said.push({ text, language: o.language }); return plain(text, o, signal); };
  const s = stream();
  if (streaming) f.providers.ttsStream = s.provider;
  const engine = new CallEngine({ ctx: ctx({ languages: ["en", "te"], voiceTuning: { streaming } }), providers: f.providers, transport: transport() });
  return { f, engine, said, s };
}

describe("in a call", () => {
  it("a live reply written in Telugu is spoken as Telugu, whatever the call's language", async () => {
    const { engine, s } = make(["ఈ టెస్ట్ మన్నెగూడ లో మాత్రమే ఉంటుంది అండి."], ["Which campus is available for the test?"], true);
    void engine.start(); await tick(800); await say(engine); await tick(3000);
    const used = s.log.sessions.filter((x) => x.texts.length);
    expect(used).toHaveLength(1);
    expect(used[0]!.language.startsWith("te")).toBe(true);
    expect(used[0]!.texts.join(" ")).toContain("మన్నెగూడ");
  });
  it("a Telugu sentence after an English one is spoken after it, as Telugu", async () => {
    const { engine, s, said } = make(["Sure, I can speak in English. ఈ టెస్ట్ మన్నెగూడ లో ఉంటుంది అండి."], ["Can you talk in English?"], true);
    void engine.start(); await tick(800); await say(engine); await tick(3000);
    const used = s.log.sessions.filter((x) => x.texts.length);
    expect(used).toHaveLength(1);
    expect(used[0]!.language.startsWith("en")).toBe(true);
    // "Sure," itself is dropped (nothing to acknowledge after the opening); the English sentence goes live, in English.
    expect(used[0]!.texts).toEqual(["I can speak in English."]);
    const telugu = said.find((x) => x.text.includes("మన్నెగూడ"));
    expect(telugu?.language.startsWith("te")).toBe(true);
    expect(engine.transcript.filter((x) => x.role === "agent").pop()!.text).toBe("I can speak in English. ఈ టెస్ట్ మన్నెగూడ లో ఉంటుంది అండి.");
  });
  it("without live voice, each sentence is spoken in its own language", async () => {
    const { engine, said } = make(["Sure. ఈ టెస్ట్ మన్నెగూడ లో ఉంటుంది అండి."], ["Can you talk in English?"], false);
    void engine.start(); await tick(800); await say(engine); await tick(3000);
    expect(said.find((x) => x.text.includes("మన్నెగూడ"))?.language.startsWith("te")).toBe(true);
  });
  it("tells the model firmly to stay in the new language", async () => {
    const { f, engine } = make(["ఈ టెస్ట్ ఉంటుంది అండి.", "మీ పిల్లలు ఏ క్లాస్ అండి?", "Okay."], ["Telugu lo cheppandi please", "nenu repu vastanu andi", "Can you talk in English please?"], false);
    void engine.start(); await tick(800);
    await say(engine); await tick(3000);
    await say(engine); await tick(3000);
    await say(engine); await tick(3000);
    const last = f.chatCalls.at(-1)!.at(-1)!.content;
    expect(last).toContain("(Reply in English.)");
    expect(last).toContain("reply only in English from now on");
  });
});

describe("English on a Cartesia voice keeps the Indian accent", () => {
  it("is sent as Hindi when the agent also speaks an Indian language", async () => {
    const { voiceLangCode } = await import("../src/prompt");
    expect(voiceLangCode("en", "cartesia:f/Vidya/3a8e", ["te", "en", "hi"])).toBe("hi-IN");
    expect(voiceLangCode("te", "cartesia:f/Vidya/3a8e", ["te", "en", "hi"])).toBe("te-IN");
    expect(voiceLangCode("en", "cartesia:f/Vidya/3a8e", ["en"])).toBe("en-IN");
    expect(voiceLangCode("en", "inworld:f/Seema/Seema", ["te", "en"])).toBe("en-IN");
    expect(voiceLangCode("en", "koyal:abc", ["te", "en"])).toBe("en-IN");
  });
});
