/**
 * An AI speech detector (Silero VAD, MIT licence, models/silero_vad.onnx): tells a human voice from a horn, a pressure
 * cooker, a fan or traffic by the sound itself, not by loudness. It runs on this server, about a millisecond per 32 ms
 * of audio, beside the call: it never holds up a reply.
 */
import { fileURLToPath } from "node:url";

const SAMPLES = 512; // 32 ms at 16 kHz, the size the model takes
const CONTEXT = 64; // the end of the previous slice, which the model also wants
const ON = 0.5, OFF = 0.35; // a voice starts above ON and lasts until it drops below OFF
const MAX_BEHIND = 6; // slices waiting; past this the line is let through on loudness alone

export const MODEL_PATH = fileURLToPath(new URL("../models/silero_vad.onnx", import.meta.url));

export interface VoiceStream {
  push(pcm: Int16Array): void;
  /** true: a voice is on the line now; false: sound that is not a voice; null: not known (yet). */
  readonly voice: boolean | null;
}
export interface SpeechModel { open(): VoiceStream }

type Ort = typeof import("onnxruntime-node");
type Session = import("onnxruntime-node").InferenceSession;

export async function loadSpeechModel(path = MODEL_PATH): Promise<SpeechModel> {
  const ort: Ort = await import("onnxruntime-node");
  const session = await ort.InferenceSession.create(path, { intraOpNumThreads: 1, interOpNumThreads: 1 });
  return { open: () => new SileroStream(ort, session) };
}

class SileroStream implements VoiceStream {
  voice: boolean | null = null;
  /** The model's last score, 0 to 1. */
  score = 0;
  private buf = new Float32Array(SAMPLES);
  private filled = 0;
  private context = new Float32Array(CONTEXT);
  private state: Float32Array = new Float32Array(2 * 128);
  private chain: Promise<void> = Promise.resolve();
  private behind = 0;
  private broken = false;
  private readonly sr: import("onnxruntime-node").Tensor;
  constructor(private readonly ort: Ort, private readonly session: Session) {
    this.sr = new ort.Tensor("int64", BigInt64Array.from([16000n]), []);
  }

  push(pcm: Int16Array): void {
    if (this.broken) return;
    for (let i = 0; i < pcm.length; i++) {
      this.buf[this.filled++] = pcm[i]! / 32768;
      if (this.filled === SAMPLES) { this.score1(this.buf); this.buf = new Float32Array(SAMPLES); this.filled = 0; }
    }
  }

  private score1(slice: Float32Array): void {
    if (this.behind >= MAX_BEHIND) { this.voice = null; return; }
    const input = new Float32Array(CONTEXT + SAMPLES);
    input.set(this.context, 0); input.set(slice, CONTEXT);
    this.context = slice.slice(SAMPLES - CONTEXT);
    this.behind++;
    this.chain = this.chain.then(async () => {
      const out = await this.session.run({
        input: new this.ort.Tensor("float32", input, [1, CONTEXT + SAMPLES]),
        state: new this.ort.Tensor("float32", this.state, [2, 1, 128]),
        sr: this.sr,
      });
      this.state = out.stateN!.data as Float32Array;
      const p = (out.output!.data as Float32Array)[0] ?? 0;
      this.score = p;
      this.voice = p >= ON ? true : p < OFF ? false : this.voice ?? false;
    }).catch(() => { this.broken = true; this.voice = null; }).finally(() => { this.behind--; });
  }

  /** For tests: resolves once every slice pushed so far has been scored. */
  settled(): Promise<void> { return this.chain; }
}
