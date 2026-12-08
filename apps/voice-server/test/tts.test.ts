import { describe, expect, it } from "vitest";
import { defaultVoiceFor, isFemaleTeluguVoice, needsFemaleTelugu, pipelineVoices, sarvamVoiceFor, voiceForLanguage, voiceLabel, voiceSpeaks, allowedLanguageVoices, languageVoiceOptions, mainVoiceFor, plivoEngineVoice } from "@botbricks/channels";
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
    // The backup is the all-language voice of the same gender.
    await say(routedTts(fake(asked, "sarvam"), undefined), "koyal:cXEjlQTYG6DCOlWVjGe9");
    expect(asked).toEqual(["plivo:abc", "sarvam:ishita", "sarvam:ishita", "sarvam:shubh"]);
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
  it("keeps the gender across languages, on Plivo wherever it has that voice", () => {
    const ritika = "koyal:Hiqcy02wuf8a4sCMcdNO";
    const plan = (chosen: string | undefined, langs: string[]) => langs.map((l) => { const id = voiceForLanguage(chosen, l, langs); return `${voiceLabel(id).name}/${id.startsWith("koyal:") ? "Plivo" : "Sarvam"}`; });
    expect(plan(ritika, ["en", "hi", "kn", "ta"])).toEqual(["Prerna/Plivo", "Ritika/Plivo", "Bhavana/Plivo", "Nandhini/Plivo"]);
    expect(plan(undefined, ["en", "hi", "te"])).toEqual(["Karan/Plivo", "Aman/Plivo", "Pavan/Plivo"]);
    expect(plan(undefined, ["en", "hi"])).toEqual(["Prerna/Plivo", "Ritika/Plivo"]);
    // Only female Telugu needs Sarvam.
    expect(plan(ritika, ["en", "te"])).toEqual(["Prerna/Plivo", "Kavitha/Sarvam"]);
    expect(plan("multi:shubh", ["en", "te"])).toEqual(["Shubh/Sarvam", "Shubh/Sarvam"]);
    expect(needsFemaleTelugu(ritika, ["en", "te"])).toBe(true);
    expect(needsFemaleTelugu(ritika, ["en", "hi"])).toBe(false);
    expect(needsFemaleTelugu(undefined, ["te"])).toBe(false);
    expect(needsFemaleTelugu("multi:ishita", ["te"])).toBe(true);
    expect(plan("set:edcruiter", ["en", "hi", "te"])).toEqual(["Aparna/Sarvam", "Sanchita/Sarvam", "Kavitha/Sarvam"]);
    expect(needsFemaleTelugu("set:edcruiter", ["te"])).toBe(true);
    expect(languageVoiceOptions("hi", "sarvam").every((v) => (/_(en)?hi_/.test(v.id) || v.id.startsWith("multi:")) && v.style)).toBe(true);
    // Every style of a voice is offered, call styles first.
    const simran = languageVoiceOptions("en", "sarvam").filter((v) => v.name === "Simran");
    expect(simran.map((v) => v.style)).toEqual(["Conversation", "Customer care", "Education", "Education, assistant", "Sales", "Payment reminders", "Automobile", "Narration", "Advertisement", "Therapist", "Same voice in every language"]);
    // Malayalam has no single-language voices, so the all-language ones cover it.
    expect(languageVoiceOptions("ml", "sarvam")).toHaveLength(37);
    // A business switched to Plivo speaks with Plivo, even if its agent had picked Sarvam's voices.
    for (const old of ["set:edcruiter", "set:male", "multi:ishita"]) expect(voiceForLanguage(plivoEngineVoice(old, ["en", "hi"]), "hi", ["en", "hi"])).toMatch(/^koyal:/);
    const all = ["en", "hi", "bn", "gu", "kn", "mr", "pa", "ta", "te"].flatMap((l) => languageVoiceOptions(l, "sarvam")).filter((v) => !v.id.startsWith("multi:"));
    expect([all.length, new Set(all.map((v) => v.id)).size, all.every((v) => v.style)]).toEqual([222, 222, true]);
    expect(languageVoiceOptions("hi", "plivo").every((v) => v.id.startsWith("koyal:"))).toBe(true);
    expect(mainVoiceFor("rahul_hi_conversational", ["hi"])).toBe("set:male");
    expect(allowedLanguageVoices({ hi: "rahul_hi_conversational", te: "x" }, ["hi", "te"], "sarvam")).toEqual({ hi: "rahul_hi_conversational" });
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
