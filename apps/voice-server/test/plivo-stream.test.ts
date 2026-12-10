import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlivoTtsStream } from "../src/plivo-stream";
import { routedTtsStream } from "../src/tts";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

class FakeSocket extends EventEmitter {
  static last: FakeSocket; readyState = 0; sent: Record<string, unknown>[] = []; url: string; headers: Record<string, string>; closed = false;
  constructor(url: string, o: { headers: Record<string, string> }) { super(); this.url = url; this.headers = o.headers; FakeSocket.last = this; }
  send(m: string) { this.sent.push(JSON.parse(m)); }
  close() { this.closed = true; }
  open() { this.readyState = 1; this.emit("open"); }
  audio(bytes: number[]) { const id = Buffer.from("reply"); const head = Buffer.alloc(2); head.writeUInt16LE(id.length); this.emit("message", Buffer.concat([head, id, Buffer.from(bytes)]), true); }
  say(m: object) { this.emit("message", Buffer.from(JSON.stringify(m)), false); }
}
const make = () => {
  const got = { bytes: [] as number[], done: 0, fail: [] as unknown[] };
  const s = new PlivoTtsStream({ authId: "MA1", authToken: "tok", socketImpl: FakeSocket as never }).open({ language: "te-IN", speaker: "cXEjlQTYG6DCOlWVjGe9", rate: 16000, tune: { pace: 1.1 } }, {
    audio: (b) => { got.bytes.push(...b); }, done: () => { got.done++; }, fail: (e) => { got.fail.push(e); },
  });
  return { s, got, sock: FakeSocket.last };
};

describe("PlivoTtsStream", () => {
  it("opens Plivo's realtime voice, sends the reply as one context, and ends on done", () => {
    const { s, got, sock } = make();
    expect(sock.url).toBe("wss://api.plivo.com/v1/Account/MA1/TTS/Realtime/");
    expect(sock.headers.Authorization).toBe(`Basic ${Buffer.from("MA1:tok").toString("base64")}`);
    s.push("Namaskaram."); s.push("Mee babu ye class?"); s.finish();
    sock.open();
    expect(sock.sent[0]).toEqual({ type: "text", context_id: "reply", text: "Namaskaram. ", voice_id: "cXEjlQTYG6DCOlWVjGe9", model_id: "koyal-v1", language: "te",
      output_format: { container: "raw", encoding: "pcm_s16le", sample_rate: 16000 }, pace: 1.1 });
    expect(sock.sent.slice(1)).toEqual([{ type: "text", context_id: "reply", text: "Mee babu ye class? " }, { type: "text", context_id: "reply", finish: true }]);
    sock.audio([1, 0, 2]); sock.audio([0]);
    expect(got.bytes).toEqual([1, 0, 2, 0]);
    sock.say({ type: "done", context_id: "reply", reason: "complete" });
    expect(got.done).toBe(1); expect(sock.closed).toBe(true);
  });
  it("reports a refusal and a connection that never opens", async () => {
    const a = make(); a.sock.open(); a.s.push("Hi"); a.sock.say({ type: "error", code: "invalid_request", message: "bad voice" });
    expect(a.got.fail).toHaveLength(1);
    const b = make(); b.s.push("Hi");
    await vi.advanceTimersByTimeAsync(2600);
    expect(b.got.fail).toHaveLength(1);
  });
  it("is chosen for Plivo voices, and a Sarvam voice of the same gender stands in when Plivo is not set up", () => {
    const opened: string[] = [];
    const fake = (name: string) => ({ open: (o: { speaker: string }) => { opened.push(`${name}:${o.speaker}`); return { push() {}, flush() {}, finish() {}, close() {} }; } });
    const h = { audio() {}, done() {}, fail() {} };
    routedTtsStream(fake("sarvam"), fake("eleven"), fake("plivo")).open({ language: "en-IN", speaker: "koyal:3gVUACYdS3ibtu8qPruB", rate: 16000 }, h);
    routedTtsStream(fake("sarvam")).open({ language: "en-IN", speaker: "koyal:3gVUACYdS3ibtu8qPruB", rate: 16000 }, h);
    expect(opened[0]).toBe("plivo:3gVUACYdS3ibtu8qPruB");
    expect(opened[1]).toMatch(/^sarvam:.*_en_/);
  });
});

describe("Prerna reading Telugu", () => {
  it("is offered for Telugu and sent the Telugu text as English, which Plivo accepts", async () => {
    const { languageVoiceOptions } = await import("@botbricks/channels");
    const { plivoLanguage, routedTts } = await import("../src/tts");
    const te = languageVoiceOptions("te", "sarvam");
    expect(te.find((v) => v.id === "koyal:3gVUACYdS3ibtu8qPruB")).toMatchObject({ name: "Prerna (English voice)", gender: "female" });
    // Plivo's Hindi voices are offered too, for Telugu and English, so Meera can speak a whole call (10 Dec).
    expect(te.find((v) => v.id === "koyal:6uWzc4xFj31t4jNJUaED")).toMatchObject({ name: "Meera (Hindi voice)", style: "Reads Telugu text" });
    expect(languageVoiceOptions("en", "sarvam").find((v) => v.id === "koyal:3gVUACYdS3ibtu8qPruB")?.name).toBe("Prerna");
    expect(plivoLanguage("koyal:3gVUACYdS3ibtu8qPruB", "te-IN")).toBe("en-IN");
    expect(plivoLanguage("koyal:cXEjlQTYG6DCOlWVjGe9", "te-IN")).toBe("te-IN");
    expect(plivoLanguage("koyal:3gVUACYdS3ibtu8qPruB", "en-IN")).toBe("en-IN");
    expect(plivoLanguage("koyal:6uWzc4xFj31t4jNJUaED", "te-IN")).toBe("hi-IN");
    expect(plivoLanguage("koyal:6uWzc4xFj31t4jNJUaED", "en-IN")).toBe("hi-IN");
    const asked: string[] = [];
    const plivo = { synthesize: async (_t: string, o: { language: string; speaker: string }) => { asked.push(`${o.speaker}/${o.language}`); return new Int16Array(4); } };
    await routedTts({ synthesize: async () => new Int16Array(4) }, plivo).synthesize("సరే అండి", { language: "te-IN", speaker: "koyal:3gVUACYdS3ibtu8qPruB", rate: 16000 });
    expect(asked).toEqual(["3gVUACYdS3ibtu8qPruB/en-IN"]);
    const opened: string[] = [];
    const fake = { open: (o: { speaker: string; language: string }) => { opened.push(`${o.speaker}/${o.language}`); return { push() {}, flush() {}, finish() {}, close() {} }; } };
    routedTtsStream(fake, undefined, fake).open({ language: "te-IN", speaker: "koyal:3gVUACYdS3ibtu8qPruB", rate: 16000 }, { audio() {}, done() {}, fail() {} });
    expect(opened).toEqual(["3gVUACYdS3ibtu8qPruB/en-IN"]);
  });
});
