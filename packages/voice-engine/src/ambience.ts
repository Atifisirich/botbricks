/**
 * A quiet office behind the agent, made by the computer (no recording, so nothing
 * to license): room hum, a far-off murmur and now and then some typing.
 */
import type { Pcm } from "./audio";

const SECONDS = 12;
const loops = new Map<number, Float32Array>();

function loop(rate: number): Float32Array {
  const made = loops.get(rate);
  if (made) return made;
  let seed = 7;
  const random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
  const out = new Float32Array(rate * SECONDS);
  let hum = 0, low = 0, high = 0;
  for (let i = 0; i < out.length; i++) {
    const noise = random() * 2 - 1, t = i / rate;
    hum += 0.03 * (noise - hum);
    low += 0.25 * (noise - low);
    high += 0.06 * (low - high);
    // The murmur swells and fades; every wave fits the loop a whole number of times, so the join is not heard.
    const swell = 0.5 + 0.25 * Math.sin((2 * Math.PI * 5 * t) / SECONDS) + 0.25 * Math.sin((2 * Math.PI * 17 * t) / SECONDS);
    out[i] = hum * 2 + (low - high) * swell * 0.8;
  }
  // Short bursts of typing.
  for (let burst = 0; burst < 5; burst++) {
    let at = Math.floor(random() * (out.length - rate));
    for (let key = 0, keys = 3 + Math.floor(random() * 6); key < keys; key++) {
      const length = Math.floor(rate * 0.012);
      for (let i = 0; i < length && at + i < out.length; i++) out[at + i] += (random() * 2 - 1) * 1.6 * Math.exp((-6 * i) / length);
      at += Math.floor(rate * (0.09 + random() * 0.12));
    }
  }
  let sum = 0;
  for (const x of out) sum += x * x;
  const scale = 1 / Math.sqrt(sum / out.length);
  for (let i = 0; i < out.length; i++) out[i] *= scale;
  loops.set(rate, out);
  return out;
}

/** Loudness (RMS) of the background at level 1; speech is usually 3000 or more. */
const FULL = 900;

/** Adds the background to `pcm`, starting `from` samples into the loop. `level` is 0 to 1. */
export function addAmbience(pcm: Pcm, rate: number, level: number, from = 0): Pcm {
  const bed = loop(rate), gain = FULL * Math.min(1, Math.max(0, level));
  const out = new Int16Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) out[i] = Math.max(-32768, Math.min(32767, Math.round(pcm[i]! + bed[(from + i) % bed.length]! * gain)));
  return out;
}
