import { resample, type Pcm, type TtsStreamProvider, type VoiceTuning } from "@botbricks/voice-engine";

/** Samples from little-endian bytes. An odd last byte is dropped. */
export function toPcm(bytes: Uint8Array): Pcm {
  const n = Math.floor(bytes.length / 2), out = new Int16Array(n);
  const view = new DataView(bytes.buffer, bytes.byteOffset, n * 2);
  for (let i = 0; i < n; i++) out[i] = view.getInt16(i * 2, true);
  return out;
}

/** Keeps the bytes of a live voice whole samples: an odd byte waits for the next piece. */
export function evenBytes(): (b: Uint8Array) => Uint8Array {
  let odd: Uint8Array | null = null;
  return (bytes) => {
    if (odd) { const all = new Uint8Array(odd.length + bytes.length); all.set(odd); all.set(bytes, odd.length); bytes = all; odd = null; }
    if (bytes.length % 2) { odd = bytes.slice(bytes.length - 1); bytes = bytes.slice(0, bytes.length - 1); }
    return bytes;
  };
}

/**
 * One line (the opening, "sorry, could you repeat that", a sample in the editor) spoken over a live voice connection,
 * returned as samples at the rate asked. Throws on any failure, so the caller can speak with Sarvam instead.
 */
export async function lineOverStream(stream: TtsStreamProvider, name: string, text: string,
  opts: { language: string; speaker: string; rate: number; tune?: VoiceTuning }, rates: number[], timeoutMs: number,
  signal?: AbortSignal, log?: (msg: string, extra?: unknown) => void): Promise<Pcm> {
  const asked = rates.includes(opts.rate) ? opts.rate : 16000;
  const t0 = Date.now();
  let first = 0;
  const chunks: Uint8Array[] = [];
  await new Promise<void>((resolve, reject) => {
    const stop = (e?: unknown) => { clearTimeout(timer); signal?.removeEventListener("abort", onAbort); if (e) reject(e); else resolve(); };
    const timer = setTimeout(() => { session.close(); stop(new Error(`${name} gave no complete line in ${timeoutMs} ms`)); }, timeoutMs);
    const onAbort = () => { session.close(); stop(signal?.reason ?? new Error("aborted")); };
    const session = stream.open({ ...opts, rate: asked }, {
      audio: (b) => { if (!first) first = Date.now() - t0; chunks.push(b); },
      done: () => stop(),
      fail: (e) => stop(e),
    }, signal);
    if (signal?.aborted) { onAbort(); return; }
    signal?.addEventListener("abort", onAbort, { once: true });
    session.push(text.slice(0, 1900));
    session.finish();
  });
  log?.(`${name} line ms`, { firstAudio: first, total: Date.now() - t0, chars: text.length });
  const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0; for (const c of chunks) { all.set(c, at); at += c.length; }
  const pcm = toPcm(all);
  if (!pcm.length) throw new Error(`${name} returned no audio`);
  return asked === opts.rate ? pcm : resample(pcm, asked, opts.rate);
}
