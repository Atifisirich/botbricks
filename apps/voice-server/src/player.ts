export const FRAME_BYTES = 640; // 20 ms of 16-bit audio at 16 kHz
export const FRAME_MS = 20;
/** A live reply waits for this much audio before it starts, so a small hiccup in the supply is not heard. */
export const PREBUFFER_FRAMES = 5;

/** Cuts 16-bit audio into exact 640-byte frames; the last frame is padded with silence. */
export function toFrames(audio: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let at = 0; at < audio.length; at += FRAME_BYTES) {
    const f = new Uint8Array(FRAME_BYTES);
    f.set(audio.subarray(at, Math.min(at + FRAME_BYTES, audio.length)));
    out.push(f);
  }
  return out;
}

interface Item { frames: Uint8Array[]; i: number; onStart?: () => void; /** More audio may still arrive. */ open?: boolean; carry?: Uint8Array; dead?: boolean }

/** Audio that is still being made: feed it as it arrives, end it when the last piece is in. */
export interface LiveAudio {
  feed(bytes: Uint8Array): void;
  end(): void;
  readonly framesPlayed: number;
  readonly framesTotal: number;
  /** No more audio will come. */
  readonly ended: boolean;
}

/** Sends queued frames at real-time pace (one per 20 ms, drift-corrected). clear() drops everything not yet sent. */
export class Player {
  private queue: Item[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private t0 = 0;
  private sent = 0;
  private paused = false;
  private idleWaiters: (() => void)[] = [];
  framesSent = 0;

  constructor(private send: (frame: Uint8Array) => void, private now: () => number = Date.now) {}

  get playing(): boolean { return this.queue.length > 0 || this.timer !== null; }
  get isPaused(): boolean { return this.paused; }

  enqueue(audio: Uint8Array, onStart?: () => void): void {
    const frames = toFrames(audio);
    if (!frames.length) { onStart?.(); return; }
    this.queue.push({ frames, i: 0, onStart });
    this.kick();
  }

  /** A reply that arrives in pieces. It starts once a little is in hand and waits, without a gap in the clock, if the supply runs short. */
  openLive(onStart?: () => void): LiveAudio {
    const item: Item = { frames: [], i: 0, onStart, open: true, carry: new Uint8Array(0) };
    this.queue.push(item);
    const kick = () => this.kick();
    return {
      feed: (bytes) => {
        if (item.dead || !item.open || !bytes.length) return;
        const all = new Uint8Array(item.carry!.length + bytes.length);
        all.set(item.carry!); all.set(bytes, item.carry!.length);
        const whole = all.length - (all.length % FRAME_BYTES);
        for (let at = 0; at < whole; at += FRAME_BYTES) item.frames.push(all.slice(at, at + FRAME_BYTES));
        item.carry = all.slice(whole);
        kick();
      },
      end: () => {
        if (item.dead || !item.open) return;
        item.open = false;
        if (item.carry!.length) { const f = new Uint8Array(FRAME_BYTES); f.set(item.carry!); item.frames.push(f); item.carry = new Uint8Array(0); }
        kick();
      },
      get framesPlayed() { return item.i; },
      get framesTotal() { return item.frames.length; },
      get ended() { return !item.open; },
    };
  }

  /** Starts the clock if nothing is being sent. Called whenever there is something new to send. */
  private kick(): void {
    if (this.timer || this.paused) return;
    this.t0 = this.now(); this.sent = 0;
    this.tick();
  }

  private tick = (): void => {
    this.timer = null;
    if (this.paused) return;
    let item = this.queue[0];
    while (item && item.i >= item.frames.length && !item.open) { this.queue.shift(); item = this.queue[0]; }
    if (!item) { this.resolveIdle(); return; }
    // A reply still being made: wait for audio (or for enough of it to start with).
    if (item.i >= item.frames.length || (item.open && item.i === 0 && item.frames.length < PREBUFFER_FRAMES)) return;
    if (item.i === 0) item.onStart?.();
    this.send(item.frames[item.i]!);
    this.framesSent++; this.sent++; item.i++;
    if (item.i >= item.frames.length && !item.open) this.queue.shift();
    if (this.queue.length === 0) { this.resolveIdle(); return; }
    const wait = Math.max(0, this.t0 + this.sent * FRAME_MS - this.now());
    this.timer = setTimeout(this.tick, wait);
  };

  /** Holds the audio where it is (the person may be speaking). Nothing is dropped. */
  pause(): void {
    if (this.paused) return;
    this.paused = true;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
  }
  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    this.kick();
  }

  /** Drops unsent audio (barge-in). The caller is responsible for telling the far end (clearAudio). */
  clear(): void {
    for (const i of this.queue) { i.dead = true; i.open = false; }
    this.queue = [];
    this.paused = false;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.resolveIdle();
  }

  whenIdle(): Promise<void> {
    if (!this.playing) return Promise.resolve();
    return new Promise((r) => this.idleWaiters.push(r));
  }
  private resolveIdle(): void { const w = this.idleWaiters; this.idleWaiters = []; w.forEach((r) => r()); }
}
