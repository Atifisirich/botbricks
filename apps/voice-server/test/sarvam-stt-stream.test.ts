import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SarvamSttStream } from "../src/sarvam-stt-stream";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

class FakeSocket extends EventEmitter {
  static last: FakeSocket; readyState = 0; sent: { event: string; audio?: string }[] = []; url: string; closed = false;
  constructor(url: string) { super(); this.url = url; FakeSocket.last = this; }
  send(m: string) { this.sent.push(JSON.parse(m)); }
  close() { this.closed = true; }
  open() { this.readyState = 1; this.emit("open"); }
  say(m: object) { this.emit("message", JSON.stringify(m)); }
}
const make = (hints = ["Sloka", "Ravi"], language = "auto") => {
  const partials: string[] = [];
  const session = new SarvamSttStream({ apiKey: "k", socketImpl: FakeSocket as never, connectTimeoutMs: 1000 }).open({ language, hints, rate: 16000 }, { partial: (t) => partials.push(t) });
  return { session, partials, sock: FakeSocket.last };
};
const pcm = new Int16Array(320).fill(100);

describe("SarvamSttStream", () => {
  it("asks for manual turns on the real-time model, with our key words", () => {
    const { sock } = make();
    const u = new URL(sock.url);
    expect(u.pathname).toBe("/speech-to-text-realtime/ws");
    expect(u.searchParams.get("model")).toBe("saaras:v4");
    expect(u.searchParams.get("endpointing")).toBe("manual");
    expect(u.searchParams.get("encoding")).toBe("linear16");
    expect(u.searchParams.get("language_code")).toBe("auto");
    expect(JSON.parse(u.searchParams.get("keyterms")!)).toEqual(["Sloka", "Ravi"]);
  });
  it("holds audio until the line is open, then sends start, audio, and the end", async () => {
    const { session, sock } = make();
    session.send(pcm); session.send(pcm);
    expect(sock.sent).toHaveLength(0);
    sock.open();
    const got = session.finish(1500);
    expect(sock.sent.map((m) => m.event)).toEqual(["speech_start", "audio_input", "audio_input", "speech_end"]);
    expect(Buffer.from(sock.sent[1]!.audio!, "base64")).toHaveLength(640);
    sock.say({ event: "transcript.partial", text: "I will" });
    sock.say({ event: "transcript.final", text: " I will pay on Monday ", language: "en-IN" });
    expect(await got).toEqual({ text: "I will pay on Monday", language: "en-IN" });
    expect(sock.closed).toBe(true);
  });
  it("passes on what is heard so far", () => {
    const { partials, sock } = make();
    sock.open(); sock.say({ event: "transcript.partial", text: "wait which" });
    expect(partials).toEqual(["wait which"]);
  });
  it("gives nothing, so the ordinary way takes over, when it cannot connect, errors, or takes too long", async () => {
    const a = make(); const ra = a.session.finish(1500);
    await vi.advanceTimersByTimeAsync(1100);
    expect(await ra).toBeUndefined();
    const b = make(); b.sock.open(); const rb = b.session.finish(1500); b.sock.say({ event: "error", code: 1, message: "x", is_fatal: true });
    expect(await rb).toBeUndefined();
    const c = make(); c.sock.open(); const rc = c.session.finish(500);
    await vi.advanceTimersByTimeAsync(600);
    expect(await rc).toBeUndefined();
    const d = make(); d.sock.open(); const rd = d.session.finish(1500); d.sock.emit("close", 1006);
    expect(await rd).toBeUndefined();
  });
  it("sends a single language when the agent has one", () => {
    const { sock } = make([], "hi-IN");
    expect(new URL(sock.url).searchParams.get("language_code")).toBe("hi-IN");
    expect(new URL(sock.url).searchParams.has("keyterms")).toBe(false);
  });
});
