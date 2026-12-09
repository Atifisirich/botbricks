import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FRAME_BYTES, PREBUFFER_FRAMES, Player } from "../src/player";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });
const bytes = (frames: number) => new Uint8Array(frames * FRAME_BYTES).fill(1);

describe("Player live audio", () => {
  it("waits for a little audio, then plays at the normal pace", async () => {
    const sent: number[] = []; const p = new Player(() => sent.push(Date.now()), Date.now);
    const live = p.openLive();
    live.feed(bytes(PREBUFFER_FRAMES - 1));
    await vi.advanceTimersByTimeAsync(100);
    expect(sent).toHaveLength(0);
    live.feed(bytes(2));
    await vi.advanceTimersByTimeAsync(0);
    expect(sent.length).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(200);
    expect(sent.length).toBeLessThanOrEqual(7);
    live.end();
    await vi.advanceTimersByTimeAsync(200);
    expect(sent).toHaveLength(PREBUFFER_FRAMES + 1);
    expect(p.playing).toBe(false);
  });
  it("waits, without finishing, when the supply runs short, and goes on when more arrives", async () => {
    const sent: number[] = []; const p = new Player(() => sent.push(1));
    const live = p.openLive();
    live.feed(bytes(PREBUFFER_FRAMES));
    await vi.advanceTimersByTimeAsync(500);
    expect(sent).toHaveLength(PREBUFFER_FRAMES);
    expect(p.playing).toBe(true);
    live.feed(bytes(3));
    await vi.advanceTimersByTimeAsync(200);
    expect(sent).toHaveLength(PREBUFFER_FRAMES + 3);
    live.end(); await vi.advanceTimersByTimeAsync(50);
    expect(p.playing).toBe(false);
  });
  it("plays a short reply that never reaches the buffer once it ends", async () => {
    const sent: number[] = []; const p = new Player(() => sent.push(1));
    const live = p.openLive(); live.feed(bytes(2)); live.end();
    await vi.advanceTimersByTimeAsync(200);
    expect(sent).toHaveLength(2);
  });
  it("pause holds the audio and resume carries on from the same place", async () => {
    const sent: number[] = []; const p = new Player(() => sent.push(1));
    p.enqueue(bytes(20));
    await vi.advanceTimersByTimeAsync(100);
    const before = sent.length;
    p.pause();
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent).toHaveLength(before);
    expect(p.playing).toBe(true);
    p.resume();
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent).toHaveLength(20);
  });
  it("clear drops a live reply and ignores audio that arrives afterwards", async () => {
    const sent: number[] = []; const p = new Player(() => sent.push(1));
    const live = p.openLive(); live.feed(bytes(10));
    await vi.advanceTimersByTimeAsync(40);
    p.clear(); live.feed(bytes(10));
    await vi.advanceTimersByTimeAsync(500);
    expect(sent.length).toBeLessThan(10);
    expect(p.playing).toBe(false);
  });
  it("reports how far it got", async () => {
    const p = new Player(() => undefined);
    const live = p.openLive(); live.feed(bytes(10)); live.end();
    await vi.advanceTimersByTimeAsync(60);
    expect(live.ended).toBe(true);
    expect(live.framesTotal).toBe(10);
    expect(live.framesPlayed).toBeGreaterThan(0);
    expect(live.framesPlayed).toBeLessThan(10);
  });
});
