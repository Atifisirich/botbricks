export const FRAME_BYTES = 160; // 20 ms of G.711 mu-law at 8 kHz
export const FRAME_MS = 20;
const MULAW_SILENCE = 0xff;

/** Cuts mu-law audio into exact 160-byte frames; the last frame is padded with silence. */
export function toFrames(mulaw: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let at = 0; at < mulaw.length; at += FRAME_BYTES) {
    const f = new Uint8Array(FRAME_BYTES).fill(MULAW_SILENCE);
    f.set(mulaw.subarray(at, Math.min(at + FRAME_BYTES, mulaw.length)));
    out.push(f);
  }
  return out;
}

interface Item { frames: Uint8Array[]; i: number; onStart?: () => void }

/** Sends queued frames at real-time pace (one per 20 ms, drift-corrected). clear() drops everything not yet sent. */
export class Player {
  private queue: Item[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private t0 = 0;
  private sent = 0;
  private idleWaiters: (() => void)[] = [];
  framesSent = 0;

  constructor(private send: (frame: Uint8Array) => void, private now: () => number = Date.now) {}

  get playing(): boolean { return this.queue.length > 0 || this.timer !== null; }

  enqueue(mulaw: Uint8Array, onStart?: () => void): void {
    const frames = toFrames(mulaw);
    if (!frames.length) { onStart?.(); return; }
    this.queue.push({ frames, i: 0, onStart });
    if (!this.timer) { this.t0 = this.now(); this.sent = 0; this.tick(); }
  }

  private tick = (): void => {
    this.timer = null;
    const item = this.queue[0];
    if (!item) { this.resolveIdle(); return; }
    if (item.i === 0) item.onStart?.();
    this.send(item.frames[item.i]!);
    this.framesSent++; this.sent++; item.i++;
    if (item.i >= item.frames.length) this.queue.shift();
    if (this.queue.length === 0) { this.resolveIdle(); return; }
    const wait = Math.max(0, this.t0 + this.sent * FRAME_MS - this.now());
    this.timer = setTimeout(this.tick, wait);
  };

  /** Drops unsent audio (barge-in). The caller is responsible for telling the far end (clearAudio). */
  clear(): void {
    this.queue = [];
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.resolveIdle();
  }

  whenIdle(): Promise<void> {
    if (!this.playing) return Promise.resolve();
    return new Promise((r) => this.idleWaiters.push(r));
  }
  private resolveIdle(): void { const w = this.idleWaiters; this.idleWaiters = []; w.forEach((r) => r()); }
}
