import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ELEVEN_MODEL, ElevenLabsTts, ElevenLabsTtsStream } from "../src/elevenlabs";
import { backupVoiceFor, flashVoiceFor } from "@botbricks/channels";
import { routedTts, routedTtsStream } from "../src/tts";

class FakeSocket extends EventEmitter {
  static last: FakeSocket; readyState = 0; sent: Record<string, unknown>[] = []; url: string; headers: Record<string, string>; closed = false;
  constructor(url: string, o: { headers: Record<string, string> }) { super(); this.url = url; this.headers = o.headers; FakeSocket.last = this; }
  send(m: string) { this.sent.push(JSON.parse(m)); }
  close() { this.closed = true; }
  open() { this.readyState = 1; this.emit("open"); }
  say(m: object) { this.emit("message", JSON.stringify(m)); }
}

describe("ElevenLabsTtsStream", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const make = () => {
    const got = { bytes: 0, done: 0, fail: [] as unknown[] };
    const s = new ElevenLabsTtsStream({ apiKey: "k", socketImpl: FakeSocket as never }).open({ language: "en-IN", speaker: "voice1", rate: 16000 }, {
      audio: (b) => { got.bytes += b.length; }, done: () => { got.done++; }, fail: (e) => { got.fail.push(e); },
    });
    return { s, got, sock: FakeSocket.last };
  };
  it("registers the voice first, sends the reply as one turn, and finishes on the final message", () => {
    const { s, got, sock } = make();
    expect(sock.url).toContain("/v1/text-to-dialogue/stream-input?model_id=eleven_v4_turbo&output_format=pcm_16000&language_code=en");
    expect(sock.headers["xi-api-key"]).toBe("k");
    s.push("Great!"); s.push("The test is on Sunday."); s.finish();
    sock.open();
    expect(sock.sent).toEqual([{ voices: ["voice1"] }, { inputs: [{ text: "Great! ", voice_id: "voice1" }] }, { inputs: [{ text: "The test is on Sunday. ", voice_id: "voice1" }] }, { close_socket: true }]);
    sock.say({ audio: Buffer.alloc(3201, 1).toString("base64") });
    sock.say({ audio: Buffer.alloc(1, 1).toString("base64") });
    expect(got.bytes).toBe(3202);
    sock.say({ is_final: true });
    expect(got.done).toBe(1);
    expect(sock.closed).toBe(true);
  });
  it("reports a refusal", () => {
    const { s, got, sock } = make();
    sock.open(); s.push("Hi there"); sock.say({ error: "voice_not_found", message: "no such voice", code: 1008 });
    expect(got.fail).toHaveLength(1);
  });
  it("reports a connection that never opens", async () => {
    const { s, got } = make(); s.push("Hi");
    await vi.advanceTimersByTimeAsync(2600);
    expect(got.fail).toHaveLength(1);
  });
});

describe("ElevenLabsTts (one line over the live connection)", () => {
  it("sends the line, closes the turn, and returns the samples", async () => {
    const p = new ElevenLabsTts({ apiKey: "k", socketImpl: FakeSocket as never }).synthesize("Hello there.", { language: "hi-IN", speaker: "voice1", rate: 16000, tune: { expressiveness: 0.7 } });
    const sock = FakeSocket.last;
    expect(sock.url).toContain(`model_id=${ELEVEN_MODEL}`);
    expect(sock.url).toContain("language_code=hi");
    sock.open();
    expect(sock.sent[0]).toMatchObject({ voices: ["voice1"] });
    expect((sock.sent[0] as { voice_settings: { stability: number } }).voice_settings.stability).toBeCloseTo(0.3);
    expect(sock.sent.slice(1)).toEqual([{ inputs: [{ text: "Hello there. ", voice_id: "voice1" }] }, { close_socket: true }]);
    sock.say({ audio: Buffer.from([1, 0, 2, 0]).toString("base64") });
    sock.say({ audio: Buffer.from([3, 0]).toString("base64") });
    sock.say({ is_final: true });
    expect([...(await p)]).toEqual([1, 2, 3]);
  });
  it("throws on a refusal so the call can use another voice", async () => {
    const p = new ElevenLabsTts({ apiKey: "k", socketImpl: FakeSocket as never }).synthesize("Hi", { language: "en-IN", speaker: "x", rate: 16000 });
    const sock = FakeSocket.last; sock.open();
    sock.say({ error: "voice_not_found", message: "no such voice", code: 1008 });
    await expect(p).rejects.toThrow(/voice_not_found/);
  });
});

describe("routing ElevenLabs voices", () => {
  const rec = (name: string, fail = false) => { const said: string[] = []; return { said, p: { synthesize: async (_t: string, o: { speaker: string }) => { if (fail) throw new Error("down"); said.push(`${name}:${o.speaker}`); return new Int16Array(10); } } }; };
  it("sends an eleven: voice to ElevenLabs without the prefix", async () => {
    const s = rec("sarvam"), e = rec("eleven");
    await routedTts(s.p, undefined, undefined, e.p).synthesize("Hi", { language: "en-IN", speaker: "eleven:ZUrEGyu8GFMwnHbvLhv2", rate: 16000 });
    expect(e.said).toEqual(["eleven:ZUrEGyu8GFMwnHbvLhv2"]);
    expect(s.said).toEqual([]);
  });
  it("speaks with a Sarvam voice of the same gender if ElevenLabs fails or is not set up", async () => {
    const s = rec("sarvam"), e = rec("eleven", true);
    await routedTts(s.p, undefined, undefined, e.p).synthesize("Hi", { language: "en-IN", speaker: "eleven:pzxut4zZz4GImZNlqQ3H", rate: 16000 });
    await routedTts(s.p, undefined).synthesize("Hi", { language: "hi-IN", speaker: "eleven:ZUrEGyu8GFMwnHbvLhv2", rate: 16000 });
    const male = flashVoiceFor(backupVoiceFor("eleven:pzxut4zZz4GImZNlqQ3H"), "en"), female = flashVoiceFor(backupVoiceFor("eleven:ZUrEGyu8GFMwnHbvLhv2"), "hi");
    expect(s.said).toEqual([`sarvam:${male}`, `sarvam:${female}`]);
    expect(male).toMatch(/_en_/); expect(female).toMatch(/_hi_/);
  });
  it("opens the live voice with the right company", () => {
    const opened: string[] = [];
    const fake = (name: string) => ({ open: (o: { speaker: string }) => { opened.push(`${name}:${o.speaker}`); return { push() {}, flush() {}, finish() {}, close() {} }; } });
    const h = { audio() {}, done() {}, fail() {} };
    routedTtsStream(fake("sarvam"), fake("eleven")).open({ language: "en-IN", speaker: "eleven:abc", rate: 16000 }, h);
    routedTtsStream(fake("sarvam"), fake("eleven")).open({ language: "en-IN", speaker: "simran_en_conversation", rate: 16000 }, h);
    routedTtsStream(fake("sarvam")).open({ language: "en-IN", speaker: "eleven:pzxut4zZz4GImZNlqQ3H", rate: 16000 }, h);
    expect(opened).toEqual(["eleven:abc", "sarvam:simran_en_conversation", `sarvam:${flashVoiceFor(backupVoiceFor("eleven:pzxut4zZz4GImZNlqQ3H"), "en")}`]);
  });
});
