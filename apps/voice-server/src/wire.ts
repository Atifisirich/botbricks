/**
 * Plivo audio-streaming WebSocket messages, isolated so a protocol change touches one file.
 * Inbound: start / media / dtmf / playedStream / clearedAudio. Outbound: playAudio / clearAudio.
 * Audio is base64 16-bit linear PCM at 16 kHz, both ways.
 */
export type Inbound =
  | { type: "start"; streamId?: string; callId?: string }
  | { type: "media"; audio: Uint8Array }
  | { type: "dtmf"; digit: string }
  | { type: "stop" }
  | { type: "other"; event: string };

const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

export function parseInbound(raw: string): Inbound | null {
  let m: Record<string, unknown>;
  try { m = obj(JSON.parse(raw)); } catch { return null; }
  const event = str(m.event);
  if (!event) return null;
  switch (event) {
    case "start": {
      const s = obj(m.start);
      return { type: "start", streamId: str(s.streamId) ?? str(s.stream_id) ?? str(m.streamId), callId: str(s.callId) ?? str(s.call_id) ?? str(s.callUuid) ?? str(m.callId) };
    }
    case "media": {
      const payload = str(obj(m.media).payload) ?? str(m.payload);
      return payload ? { type: "media", audio: new Uint8Array(Buffer.from(payload, "base64")) } : null;
    }
    case "dtmf": { const d = str(obj(m.dtmf).digit) ?? str(m.digit); return d && /^[0-9*#]$/.test(d) ? { type: "dtmf", digit: d } : null; }
    case "stop": return { type: "stop" };
    default: return { type: "other", event };
  }
}

export const encodePlayAudio = (frame: Uint8Array, streamId?: string): string =>
  JSON.stringify({ event: "playAudio", ...(streamId ? { streamId } : {}), media: { contentType: "audio/x-l16", sampleRate: 16000, payload: Buffer.from(frame).toString("base64") } });
export const encodeClearAudio = (streamId?: string): string => JSON.stringify({ event: "clearAudio", ...(streamId ? { streamId } : {}) });

/**
 * Turns inbound audio bytes into samples. Providers do not always send the byte order their docs name (Edcruiter
 * found little-endian where big-endian was documented), so it is read from the first half second of sound on each
 * call: read the wrong way round, quiet audio turns into loud noise, so the quieter reading is the right one.
 */
export class PcmReader {
  private be = 0;
  private le = 0;
  private frames = 0;
  private decided: boolean | null = null;
  get bigEndian(): boolean { return this.decided ?? this.be < this.le; }
  read(bytes: Uint8Array): Int16Array {
    const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (this.decided === null) {
      let be = 0, le = 0;
      for (let i = 0; i + 1 < b.length; i += 2) { be += Math.abs(b.readInt16BE(i)); le += Math.abs(b.readInt16LE(i)); }
      if (be || le) { this.be += be; this.le += le; if (++this.frames >= 25) this.decided = this.be < this.le; }
    }
    const big = this.bigEndian, out = new Int16Array(b.length >> 1);
    for (let i = 0; i < out.length; i++) out[i] = big ? b.readInt16BE(i * 2) : b.readInt16LE(i * 2);
    return out;
  }
}
