import { describe, it, expect } from "vitest";
import { mulawEncode, mulawDecode, resample, wavWrap, unwrapWav, chunkPcm, addAmbience, rms } from "../src";
describe("g711 µ-law / audio", () => {
  it("µ-law round-trips within quantisation error", () => {
    const pcm = Int16Array.from({ length: 160 }, (_, i) => Math.round(8000 * Math.sin(i / 5)));
    const back = mulawDecode(mulawEncode(pcm));
    for (let i = 0; i < pcm.length; i++) expect(Math.abs(back[i]! - pcm[i]!)).toBeLessThan(Math.max(300, Math.abs(pcm[i]!) * 0.05));
  });
  it("8 kHz 20 ms frame is 160 bytes", () => { expect(mulawEncode(new Int16Array(160)).length).toBe(160); });
  it("resample 8k->16k doubles samples", () => { expect(resample(new Int16Array(160), 8000, 16000).length).toBe(320); });
  it("going down keeps speech and removes what would fold back as blur", () => {
    const level = (hz: number) => rms(resample(Int16Array.from({ length: 16000 }, (_, i) => Math.round(8000 * Math.sin((2 * Math.PI * hz * i) / 16000))), 16000, 8000).subarray(200, 7800)) / (8000 / Math.SQRT2);
    expect(level(1000)).toBeGreaterThan(0.97);
    expect(level(3000)).toBeGreaterThan(0.9);
    expect(level(5000)).toBeLessThan(0.05);
  });
  it("adds a quiet office background, louder at a higher level, nothing at zero", () => {
    const quiet = new Int16Array(16000 * 12);
    expect(rms(addAmbience(quiet, 16000, 0))).toBe(0);
    expect(Math.round(rms(addAmbience(quiet, 16000, 1)) / 100)).toBe(9);
    expect(rms(addAmbience(quiet, 16000, 0.4))).toBeLessThan(500);
  });
  it("wav wrap/unwrap", () => { const p = Int16Array.from([1, 2, 3, -4]); const u = unwrapWav(wavWrap(p, 16000)); expect(u.rate).toBe(16000); expect(Array.from(u.pcm)).toEqual([1, 2, 3, -4]); });
  it("chunks into 20 ms frames", () => { expect(chunkPcm(new Int16Array(800), 8000, 20).length).toBe(5); });
});
