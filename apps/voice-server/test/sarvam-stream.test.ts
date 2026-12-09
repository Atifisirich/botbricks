import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SarvamTtsStream, toPcmBytes } from "../src/sarvam-stream";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

class FakeSocket extends EventEmitter {
  static last: FakeSocket; readyState = 0; sent: { type: string; data?: Record<string, unknown> }[] = []; url: string; closed = false;
  constructor(url: string) { super(); this.url = url; FakeSocket.last = this; }
  send(m: string) { this.sent.push(JSON.parse(m)); }
  close() { this.closed = true; }
  open() { this.readyState = 1; this.emit("open"); }
  audio(bytes: number) { this.emit("message", JSON.stringify({ type: "audio", data: { audio: Buffer.alloc(bytes, 1).toString("base64") } })); }
  final() { this.emit("message", JSON.stringify({ type: "event", data: { event_type: "final" } })); }
}
const make = () => {
  const got = { bytes: 0, done: 0, fail: [] as unknown[] };
  const stream = new SarvamTtsStream({ apiKey: "k", socketImpl: FakeSocket as never, connectTimeoutMs: 1000 });
  const session = stream.open({ language: "en-IN", speaker: "simran_en_conversation", rate: 16000, tune: { pace: 1.1 } }, {
    audio: (b) => { got.bytes += b.length; }, done: () => { got.done++; }, fail: (e) => { got.fail.push(e); },
  });
  return { got, session, sock: FakeSocket.last };
};

describe("SarvamTtsStream", () => {
  it("opens the real-time model, sends the voice first, then the text, and finishes after a quiet moment", async () => {
    const { got, session, sock } = make();
    expect(sock.url).toContain("model=bulbul%3Av4-flash");
    session.push("Great!"); session.flush(); session.push("The test is on Sunday."); session.finish();
    expect(sock.sent).toHaveLength(0); // nothing goes before the connection is open
    sock.open();
    expect(sock.sent.map((m) => m.type)).toEqual(["config", "text", "flush", "text", "flush"]);
    expect(sock.sent[0]!.data).toMatchObject({ language_code: "en-IN", speaker: "simran_en_conversation", output_audio_codec: "linear16", speech_sample_rate: 16000, pace: 1.1 });
    sock.audio(3200); sock.final(); sock.audio(6400); sock.final();
    expect(got.bytes).toBe(9600);
    expect(got.done).toBe(0);
    await vi.advanceTimersByTimeAsync(400);
    expect(got.done).toBe(1);
    expect(got.fail).toHaveLength(0);
    expect(sock.closed).toBe(true);
  });
  it("is not done while audio is still arriving", async () => {
    const { got, session, sock } = make();
    sock.open(); session.push("Hello there, how are you today?"); session.finish();
    sock.audio(100); sock.final();
    await vi.advanceTimersByTimeAsync(300);
    sock.audio(100);
    await vi.advanceTimersByTimeAsync(300);
    expect(got.done).toBe(0);
    await vi.advanceTimersByTimeAsync(100);
    expect(got.done).toBe(1);
  });
  it("reports a refusal from the server", () => {
    const { got, session, sock } = make();
    sock.open(); session.push("Hi"); sock.emit("message", JSON.stringify({ type: "error", data: { code: 422, message: "bad speaker" } }));
    expect(got.fail).toHaveLength(1);
    expect(String(got.fail[0])).toContain("bad speaker");
  });
  it("reports a connection that never opens, and one that drops before the reply is whole", async () => {
    const a = make(); a.session.push("Hi");
    await vi.advanceTimersByTimeAsync(1100);
    expect(a.got.fail).toHaveLength(1);
    const b = make(); b.sock.open(); b.session.push("Hi there my friend"); b.sock.audio(200); b.sock.emit("close", 1006);
    expect(b.got.fail).toHaveLength(1);
  });
  it("finishes at once when there was nothing to say", () => {
    const { got, session } = make();
    session.finish();
    expect(got.done).toBe(1);
  });
  it("stops quietly when closed", () => {
    const { got, session, sock } = make();
    sock.open(); session.push("Hi"); session.close();
    expect(sock.closed).toBe(true);
    sock.emit("close", 1000);
    expect(got.fail).toHaveLength(0); expect(got.done).toBe(0);
  });
});

describe("toPcmBytes", () => {
  it("passes bare samples through and carries an odd byte to the next piece", () => {
    const a = toPcmBytes(new Uint8Array([1, 2, 3]), 16000, null);
    expect(a.bytes).toHaveLength(2); expect(a.odd).toEqual(new Uint8Array([3]));
    const b = toPcmBytes(new Uint8Array([4, 5]), 16000, a.odd);
    expect([...b.bytes]).toEqual([3, 4]); expect(b.odd).toEqual(new Uint8Array([5]));
  });
  it("takes the samples out of a WAV file", () => {
    const wav = Buffer.alloc(44 + 4); wav.write("RIFF", 0); wav.writeUInt32LE(40, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(4, 40); wav.writeInt16LE(1000, 44); wav.writeInt16LE(-1000, 46);
    const r = toPcmBytes(wav, 16000, null);
    expect(r.bytes).toHaveLength(4);
  });
});
