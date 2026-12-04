/**
 * Vobiz <Stream> WebSocket messages, isolated so a correction after reading the official docs touches one file.
 *
 * CONFIRMED (Vobiz-X-Pipecat README): inbound events start / media / dtmf / playedStream / clearedAudio; outbound
 * playAudio / clearAudio / stop; audio is base64 mu-law 8 kHz.
 * NOT CONFIRMED: the exact JSON nesting. This follows the Plivo audio-streaming shape (Vobiz's API is Plivo-style) and
 * the parser accepts both nested (media.payload) and flat (payload) forms.
 * TODO(verify-against-docs): field names below.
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
  JSON.stringify({ event: "playAudio", ...(streamId ? { streamId } : {}), media: { contentType: "audio/x-mulaw", sampleRate: 8000, payload: Buffer.from(frame).toString("base64") } });
export const encodeClearAudio = (streamId?: string): string => JSON.stringify({ event: "clearAudio", ...(streamId ? { streamId } : {}) });
export const encodeStop = (streamId?: string): string => JSON.stringify({ event: "stop", ...(streamId ? { streamId } : {}) });
