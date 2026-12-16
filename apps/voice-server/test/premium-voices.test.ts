import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CartesiaTts, CartesiaTtsStream } from "../src/cartesia";
import { InworldTts, InworldTtsStream } from "../src/inworld";
import { routedTts } from "../src/tts";
import { mostSpoken } from "../src/engine";
import { costOf, emptyUsage, rateCard } from "@botbricks/voice-engine";

class FakeSocket extends EventEmitter {
  static last: FakeSocket; readyState = 0; sent: Record<string, unknown>[] = []; url: string; headers: Record<string, string>; closed = false;
  constructor(url: string, o: { headers: Record<string, string> }) { super(); this.url = url; this.headers = o.headers; FakeSocket.last = this; }
  send(m: string) { this.sent.push(JSON.parse(m)); }
  close() { this.closed = true; }
  open() { this.readyState = 1; this.emit("open"); }
  say(m: object) { this.emit("message", JSON.stringify(m)); }
}
const b64 = (bytes: number[]) => Buffer.from(bytes).toString("base64");
const handlers = () => {
  const got = { bytes: 0, done: 0, fail: [] as unknown[] };
  return { got, h: { audio: (b: Uint8Array) => { got.bytes += b.length; }, done: () => { got.done++; }, fail: (e: unknown) => { got.fail.push(e); } } };
};

describe("Cartesia (Premium 2)", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  it("sends each sentence in one context, ends it with an empty piece, and finishes on done", () => {
    const { got, h } = handlers();
    const s = new CartesiaTtsStream({ apiKey: "k", socketImpl: FakeSocket as never }).open({ language: "te-IN", speaker: "v1", rate: 16000, tune: { pace: 1.1 } }, h);
    const sock = FakeSocket.last;
    expect(sock.url).toBe("wss://api.cartesia.ai/tts/websocket");
    expect(sock.headers["X-API-Key"]).toBe("k");
    s.push("Namaskaram."); s.push("Test Sunday."); s.finish();
    sock.open();
    expect(sock.sent.map(m => [m.transcript, m.continue])).toEqual([["Namaskaram. ", true], ["Test Sunday. ", true], ["", false]]);
    expect(sock.sent[0]).toMatchObject({ model_id: "sonic-3.6", voice: { mode: "id", id: "v1" }, language: "te", generation_config: { speed: 1.1 },
      output_format: { container: "raw", encoding: "pcm_s16le", sample_rate: 16000 } });
    expect(new Set(sock.sent.map(m => m.context_id)).size).toBe(1);
    sock.say({ type: "chunk", data: b64([1, 0, 2]) });
    sock.say({ type: "chunk", data: b64([0]) });
    expect(got.bytes).toBe(4);
    sock.say({ type: "done" });
    expect(got.done).toBe(1);
  });
  it("reports a refusal so the call speaks with Sarvam", () => {
    const { got, h } = handlers();
    const s = new CartesiaTtsStream({ apiKey: "k", socketImpl: FakeSocket as never }).open({ language: "hi-IN", speaker: "bad", rate: 16000 }, h);
    FakeSocket.last.open(); s.push("Hi");
    FakeSocket.last.say({ type: "error", status_code: 400, message: "voice not found" });
    expect(got.fail).toHaveLength(1);
  });
  it("speaks one line and returns the samples", async () => {
    const p = new CartesiaTts({ apiKey: "k", socketImpl: FakeSocket as never }).synthesize("Hello.", { language: "en-IN", speaker: "v1", rate: 16000 });
    const sock = FakeSocket.last; sock.open();
    sock.say({ type: "chunk", data: b64([5, 0, 6, 0]) }); sock.say({ type: "done" });
    expect([...(await p)]).toEqual([5, 6]);
  });
});

describe("Inworld (Premium 3)", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  it("creates the context first, sends each sentence, closes it, and finishes when it is closed", () => {
    const { got, h } = handlers();
    const s = new InworldTtsStream({ apiKey: "abc", socketImpl: FakeSocket as never }).open({ language: "hi-IN", speaker: "Ishita", rate: 16000 }, h);
    const sock = FakeSocket.last;
    expect(sock.url).toContain("api.inworld.ai/tts/v1/voice:streamBidirectional");
    expect(sock.headers.Authorization).toBe("Basic abc");
    s.push("Namaste."); s.finish();
    sock.open();
    expect(sock.sent[0]).toMatchObject({ create: { voiceId: "Ishita", modelId: "inworld-tts-2-flash", audioConfig: { audioEncoding: "PCM", sampleRateHertz: 16000 } } });
    expect(sock.sent.some(m => (m.send_text as { text?: string } | undefined)?.text?.includes("Namaste."))).toBe(true);
    expect(sock.sent.at(-1)).toHaveProperty("close_context");
    sock.say({ result: { audioChunk: { audioContent: b64([1, 0, 2, 0]) } } });
    expect(got.bytes).toBe(4);
    sock.say({ result: { contextClosed: {} } });
    expect(got.done).toBe(1);
  });
  it("reports an error status so the call speaks with Sarvam", () => {
    const { got, h } = handlers();
    const s = new InworldTtsStream({ apiKey: "abc", socketImpl: FakeSocket as never }).open({ language: "te-IN", speaker: "Nobody", rate: 16000 }, h);
    FakeSocket.last.open(); s.push("Hi");
    FakeSocket.last.say({ result: { status: { code: 5, message: "voice not found" } } });
    expect(got.fail).toHaveLength(1);
  });
  it("speaks one line and returns the samples", async () => {
    const p = new InworldTts({ apiKey: "abc", socketImpl: FakeSocket as never }).synthesize("Hello.", { language: "en-IN", speaker: "Arjun", rate: 16000 });
    const sock = FakeSocket.last; sock.open();
    sock.say({ result: { audioChunk: { audioContent: b64([7, 0]) } } }); sock.say({ result: { contextClosed: {} } });
    expect([...(await p)]).toEqual([7]);
  });
});

describe("routing premium voices", () => {
  const fake = (name: string, fail = false) => ({ calls: [] as string[], async synthesize(_t: string, o: { speaker: string }) { this.calls.push(o.speaker); if (fail) throw new Error(name); return new Int16Array([1]); } });
  it("sends cartesia: and inworld: voices to their company without the prefix", async () => {
    const sarvam = fake("s"), plivo = fake("p"), cartesia = fake("c"), inworld = fake("i");
    const tts = routedTts(sarvam, plivo, undefined, undefined, { cartesia, inworld });
    await tts.synthesize("Hi", { language: "hi-IN", speaker: "cartesia:abc", rate: 16000 });
    await tts.synthesize("Hi", { language: "hi-IN", speaker: "inworld:Ishita", rate: 16000 });
    expect(cartesia.calls).toEqual(["abc"]); expect(inworld.calls).toEqual(["Ishita"]); expect(sarvam.calls).toEqual([]);
  });
  it("falls back to a Sarvam voice when the company fails or is not set up", async () => {
    const sarvam = fake("s"), plivo = fake("p");
    const tts = routedTts(sarvam, plivo, () => {}, undefined, { cartesia: fake("c", true) });
    await tts.synthesize("Hi", { language: "hi-IN", speaker: "cartesia:abc", rate: 16000 });
    await tts.synthesize("Hi", { language: "hi-IN", speaker: "inworld:Ishita", rate: 16000 });
    expect(sarvam.calls).toHaveLength(2);
  });
});

describe("cost split by company", () => {
  it("prices Cartesia and Inworld characters on their own rates", () => {
    const card = rateCard("sarvam", { USD_INR: "100" });
    const c = costOf({ ...emptyUsage(), ttsCartesiaChars: 1000, ttsInworldChars: 2000 }, card);
    expect(c.ttsCartesia).toBeCloseTo(4.5);  // Rs 4.50 per 1,000
    expect(c.ttsInworld).toBeCloseTo(4.5);   // Rs 2.25 per 1,000 x 2
    expect(c.tts).toBeCloseTo(9);
    expect(costOf({ ...emptyUsage(), ttsCartesiaChars: 1000 }, rateCard("sarvam", { VOICE_TTS_CARTESIA_INR_PER_1K: "3" })).ttsCartesia).toBeCloseTo(3);
  });
  it("labels the call by the company that spoke most", () => {
    expect(mostSpoken({ ...emptyUsage(), ttsCartesiaChars: 500, ttsChars: 20 })).toBe("cartesia");
    expect(mostSpoken({ ...emptyUsage(), ttsInworldChars: 500, ttsKoyalChars: 30 })).toBe("inworld");
    expect(mostSpoken({ ...emptyUsage() })).toBe("plivo");
  });
});

import { allowedLanguageVoices, backupVoiceFor, libraryVoiceId, parseLibraryVoice, voiceForLanguage, voiceGender, voiceLabel } from "@botbricks/channels";
import { VoiceLibrary } from "../src/voice-library";

describe("voices chosen from a company's library", () => {
  const meera = libraryVoiceId("cartesia", "a81fccdc-5595", "female", "Meera / Hindi");
  it("carries the gender and name, and sends the company only its own id", async () => {
    expect(meera).toBe("cartesia:f/Meera Hindi/a81fccdc-5595");
    expect(parseLibraryVoice(meera)).toEqual({ company: "cartesia", gender: "female", name: "Meera Hindi", id: "a81fccdc-5595" });
    expect(voiceGender(meera, ["te"])).toBe("female");
    expect(voiceLabel(meera).name).toBe("Meera Hindi");
    expect(backupVoiceFor(libraryVoiceId("inworld", "Arjun", "male", "Arjun"))).toMatch(/shubh/);
    // A voice made for another language speaks this one too.
    expect(voiceForLanguage(meera, "te", ["hi", "te"])).toBe(meera);
    const cartesia = { calls: [] as string[], async synthesize(_t: string, o: { speaker: string }) { this.calls.push(o.speaker); return new Int16Array([1]); } };
    const none = { async synthesize() { return new Int16Array([1]); } };
    await routedTts(none, none, undefined, undefined, { cartesia }).synthesize("Hi", { language: "te-IN", speaker: meera, rate: 16000 });
    expect(cartesia.calls).toEqual(["a81fccdc-5595"]);
  });
  it("keeps a library voice only when the business has that company", () => {
    const inworld = libraryVoiceId("inworld", "Aanya", "female", "Aanya");
    expect(allowedLanguageVoices({ hi: inworld }, ["hi"], "plivo", false, ["inworld"])).toEqual({ hi: inworld });
    expect(allowedLanguageVoices({ hi: inworld }, ["hi"], "plivo", false, ["cartesia"])).toEqual({});
  });
});

describe("VoiceLibrary", () => {
  it("reads every page of Cartesia and keeps each voice's languages", async () => {
    const pages = [
      { data: [{ id: "a", name: "Zara", gender: "feminine", language: "hi", country: "IN", tagline: "Warm", description: "d", status: "active", accents: [{ locale: "hi-IN", is_native: true }, { locale: "te-IN", is_native: false }] }], has_more: true },
      { data: [{ id: "b", name: "Arun", gender: "masculine", language: "te", accents: [] }], has_more: false },
    ];
    const urls: string[] = [];
    const lib = new VoiceLibrary({ cartesia: "k" }, (async (u: string) => { urls.push(u); return new Response(JSON.stringify(pages[urls.length - 1])); }) as never);
    const v = await lib.list("cartesia")!;
    expect(v.map((x) => [x.name, x.gender, x.language, x.region, x.alsoSpeaks])).toEqual([["Arun", "male", "te", undefined, []], ["Zara", "female", "hi", "IN", ["te"]]]);
    expect(urls[1]).toContain("starting_after=a");
    await lib.list("cartesia");
    expect(urls).toHaveLength(2);
    expect(lib.list("inworld")).toBeNull();
  });
  it("reads Inworld's language and region", async () => {
    const lib = new VoiceLibrary({ inworld: "k" }, (async () => new Response(JSON.stringify({ voices: [{ voiceId: "Aanya", displayName: "Aanya", gender: "female", languageCode: "hi-IN", ageGroup: "middle_aged", tags: ["formal", "hindi"] }] }))) as never);
    expect(await lib.list("inworld")).toEqual([{ id: "Aanya", name: "Aanya", description: "", gender: "female", language: "hi", region: "IN", tagline: "middle aged, formal" }]);
  });
});
