import { describe, expect, it } from "vitest";
import { defaultVoiceFor, isFemaleTeluguVoice, multilingualVoice, needsFemaleTelugu, pipelineVoices, sarvamVoiceFor, voiceSpeaks } from "@botbricks/channels";
import type { TtsProvider } from "@botbricks/voice-engine";
import { routedTts } from "../src/tts";

const fake = (asked: string[], name: string, fail = false): TtsProvider => ({
  async synthesize(_t, o) { asked.push(`${name}:${o.speaker}`); if (fail) throw new Error("down"); return new Int16Array(1); },
});
const say = (t: TtsProvider, speaker: string, language = "te-IN") => t.synthesize("x", { language, speaker, rate: 16000 });

describe("which voice speaks", () => {
  it("sends Koyal voices to Plivo and others to Sarvam", async () => {
    const asked: string[] = [];
    const t = routedTts(fake(asked, "sarvam"), fake(asked, "plivo"));
    await say(t, "koyal:abc");
    await say(t, "kavitha_te_narration");
    expect(asked).toEqual(["plivo:abc", "sarvam:kavitha_te_narration"]);
  });
  it("falls back to Sarvam when Plivo fails or is off", async () => {
    const asked: string[] = [];
    await say(routedTts(fake(asked, "sarvam"), fake(asked, "plivo", true)), "koyal:abc");
    await say(routedTts(fake(asked, "sarvam"), undefined), "koyal:abc", "hi-IN");
    expect(asked).toEqual(["plivo:abc", "sarvam:tarun_te_narration", "sarvam:sanchita_hi_interview"]);
  });
  it("offers female Telugu only when the client is allowed it, and never as a default or backup", () => {
    const female = (v: { name: string }) => /female, Telugu/.test(v.name);
    expect(pipelineVoices().filter(female)).toEqual([]);
    const on = pipelineVoices({ femaleTelugu: true }).filter(female);
    expect(on.length).toBe(3);
    expect(on.every((v) => isFemaleTeluguVoice(v.id))).toBe(true);
    expect(isFemaleTeluguVoice(defaultVoiceFor("te"))).toBe(false);
    expect(isFemaleTeluguVoice(sarvamVoiceFor("te"))).toBe(false);
  });
  it("uses one all-language voice for several languages, keeping Telugu male unless permitted", () => {
    const ritika = "koyal:Hiqcy02wuf8a4sCMcdNO";
    expect(multilingualVoice(undefined, ["en", "te"])).toBe("multi:shubh");
    expect(multilingualVoice(ritika, ["en", "hi"])).toBe("multi:ishita");
    expect(multilingualVoice(ritika, ["en", "te"])).toBe("multi:shubh");
    expect(multilingualVoice("kavitha_te_narration", ["en", "te"])).toBe("multi:ishita");
    expect(needsFemaleTelugu("multi:ishita", ["te"])).toBe(true);
    expect(needsFemaleTelugu("multi:ishita", ["en"])).toBe(false);
    expect(voiceSpeaks(ritika, "en")).toBe(false);
  });
  it("sends the all-language voice to its own model", async () => {
    const asked: string[] = [];
    await say(routedTts(fake(asked, "sarvam"), fake(asked, "plivo"), undefined, fake(asked, "v3")), "multi:shubh");
    expect(asked).toEqual(["v3:shubh"]);
  });
  it("picks a voice that has the language", () => {
    for (const l of ["en", "hi", "te", "ta", "kn"]) expect(voiceSpeaks(defaultVoiceFor(l), l)).toBe(true);
    expect(defaultVoiceFor("ml")).not.toContain("koyal:");
    expect(voiceSpeaks(defaultVoiceFor("hi"), "te")).toBe(false);
    expect(pipelineVoices().every((v) => v.id.length <= 120)).toBe(true);
  });
});
