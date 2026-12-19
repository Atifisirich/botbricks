import { describe, expect, it } from "vitest";
import { flashVoiceFor, defaultVoiceFor, isFemaleTeluguVoice, needsFemaleTelugu, pipelineVoices, sarvamVoiceFor, voiceForLanguage, voiceLabel, voiceSpeaks, allowedLanguageVoices, languageVoiceOptions, mainVoiceFor, plivoEngineVoice } from "@botbricks/channels";
import type { TtsProvider } from "@botbricks/voice-engine";
import { routedTts, routedTtsStream } from "../src/tts";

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
    // The backup is a live-call (v4-flash) voice of the same gender, in the language being spoken.
    await say(routedTts(fake(asked, "sarvam"), undefined), "koyal:cXEjlQTYG6DCOlWVjGe9");
    expect(asked).toEqual(["plivo:abc", "sarvam:kavitha_te_conversation", "sarvam:ishita_hi_edtech", "sarvam:tarun_te_narration"]);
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
    expect(plan("multi:shubh", ["en", "te"])).toEqual(["Shubh/Sarvam", "Tarun/Sarvam"]);
    expect(needsFemaleTelugu(ritika, ["en", "te"])).toBe(true);
    expect(needsFemaleTelugu(ritika, ["en", "hi"])).toBe(false);
    expect(needsFemaleTelugu(undefined, ["te"])).toBe(false);
    expect(needsFemaleTelugu("multi:ishita", ["te"])).toBe(true);
    expect(plan("set:edcruiter", ["en", "hi", "te"])).toEqual(["Aparna/Sarvam", "Sanchita/Sarvam", "Kavitha/Sarvam"]);
    expect(needsFemaleTelugu("set:edcruiter", ["te"])).toBe(true);
    expect(languageVoiceOptions("hi", "sarvam").filter((v) => !/^(eleven|koyal|cartesia|inworld):/.test(v.id)).every((v) => /_(en)?hi_/.test(v.id) && v.style)).toBe(true);
    // A business offers every premium company it has: all three by default, only those the super admin ticked otherwise.
    const companies = (allowed?: ("eleven" | "cartesia" | "inworld")[]) => [...new Set(languageVoiceOptions("te", "sarvam", false, allowed).map((v) => v.id.split(":")[0]).filter((c) => ["eleven", "cartesia", "inworld"].includes(c!)))];
    expect(companies()).toEqual(["eleven", "cartesia", "inworld"]);
    expect(companies(["cartesia", "inworld"])).toEqual(["cartesia", "inworld"]);
    expect(companies([])).toEqual([]);
    // Premium (ElevenLabs) voices speak every language; a female one in Telugu only with the admin's permission.
    expect(languageVoiceOptions("hi", "sarvam").some((v) => v.id.startsWith("eleven:") && v.gender === "female")).toBe(true);
    expect(languageVoiceOptions("te", "plivo").filter((v) => v.id.startsWith("eleven:")).every((v) => v.gender === "male")).toBe(true);
    expect(languageVoiceOptions("te", "plivo", true).some((v) => v.id.startsWith("eleven:") && v.gender === "female")).toBe(true);
    expect(languageVoiceOptions("te", "sarvam").some((v) => v.id === "eleven:ZUrEGyu8GFMwnHbvLhv2")).toBe(true);
    expect(allowedLanguageVoices({ te: "eleven:ZUrEGyu8GFMwnHbvLhv2" }, ["te"], "sarvam")).toEqual({ te: "eleven:ZUrEGyu8GFMwnHbvLhv2" });
    expect(voiceForLanguage("eleven:ZUrEGyu8GFMwnHbvLhv2", "te", ["en", "te"])).toBe("eleven:ZUrEGyu8GFMwnHbvLhv2");
    expect(needsFemaleTelugu("eleven:ZUrEGyu8GFMwnHbvLhv2", ["te"])).toBe(true);
    // Every style of a voice is offered, call styles first.
    const simran = languageVoiceOptions("en", "sarvam").filter((v) => v.name === "Simran");
    expect(simran.map((v) => v.style)).toEqual(["Conversation", "Customer care", "Education", "Education, assistant", "Sales", "Payment reminders", "Automobile", "Narration", "Advertisement", "Therapist"]);
    // The old all-language (bulbul:v3) voices are no longer offered: v3 is not made for live calls.
    expect(["en", "hi", "te", "ml"].flatMap((l) => languageVoiceOptions(l, "sarvam")).some((v) => v.id.startsWith("multi:"))).toBe(false);
    // A business switched to Plivo speaks with Plivo, even if its agent had picked Sarvam's voices.
    for (const old of ["set:edcruiter", "set:male", "multi:ishita"]) expect(voiceForLanguage(plivoEngineVoice(old, ["en", "hi"]), "hi", ["en", "hi"])).toMatch(/^koyal:/);
    const all = ["en", "hi", "bn", "gu", "kn", "mr", "pa", "ta", "te"].flatMap((l) => languageVoiceOptions(l, "sarvam")).filter((v) => !/^(multi|eleven|koyal|cartesia|inworld):/.test(v.id));
    expect([all.length, new Set(all.map((v) => v.id)).size, all.every((v) => v.style)]).toEqual([222, 222, true]);
    // Every business can pick any company's voice for its agent; Plivo's come first on the Plivo engine.
    expect(languageVoiceOptions("hi", "plivo")[0]!.id).toMatch(/^koyal:/);
    expect(languageVoiceOptions("hi", "sarvam").some((v) => v.id.startsWith("koyal:"))).toBe(true);
    expect(languageVoiceOptions("hi", "plivo").some((v) => /_hi_/.test(v.id))).toBe(true);
    // A female Telugu voice from Sarvam fills Plivo's gap, with the admin's permission on the Plivo engine.
    expect(languageVoiceOptions("te", "plivo").some((v) => v.gender === "female" && !/^(cartesia|inworld):/.test(v.id))).toBe(false);
    // Cartesia and Inworld have their own female Telugu voices, so they need no permission.
    expect(languageVoiceOptions("te", "plivo").some((v) => v.gender === "female" && v.id.startsWith("cartesia:"))).toBe(true);
    expect(languageVoiceOptions("te", "plivo", true).some((v) => v.id === "kavitha_te_conversation")).toBe(true);
    expect(languageVoiceOptions("te", "sarvam").some((v) => v.id === "kavitha_te_conversation")).toBe(true);
    expect(mainVoiceFor("rahul_hi_conversational", ["hi"])).toBe("set:male");
    expect(allowedLanguageVoices({ hi: "rahul_hi_conversational", te: "x" }, ["hi", "te"], "sarvam")).toEqual({ hi: "rahul_hi_conversational" });
    expect(voiceSpeaks(ritika, "en")).toBe(false);
  });
  it("speaks an old all-language voice with the live-call model, same speaker where it exists", async () => {
    const asked: string[] = [];
    await say(routedTts(fake(asked, "sarvam"), fake(asked, "plivo")), "multi:shubh", "en-IN");
    await say(routedTts(fake(asked, "sarvam"), fake(asked, "plivo")), "multi:kavitha", "en-IN");
    expect(asked[0]).toMatch(/^sarvam:shubh_en_/);
    expect(asked[1]).toBe("sarvam:simran_en_conversation");
    expect(flashVoiceFor("multi:suhani", "te")).toBe("kavitha_te_conversation");
    expect(flashVoiceFor("multi:ishita", "ml")).toBe("");
  });
  it("picks a voice that has the language", () => {
    for (const l of ["en", "hi", "te", "ta", "kn"]) expect(voiceSpeaks(defaultVoiceFor(l), l)).toBe(true);
    expect(defaultVoiceFor("ml")).not.toContain("koyal:");
    expect(voiceSpeaks(defaultVoiceFor("hi"), "te")).toBe(false);
    expect(pipelineVoices().every((v) => v.id.length <= 120)).toBe(true);
  });
});

describe("a Hindi Plivo voice speaking English", () => {
  const meera = "koyal:6uWzc4xFj31t4jNJUaED", prerna = languageVoiceOptions("en", "plivo").find((v) => v.name === "Prerna")!.id;
  it("says numbers in English on a live reply: 'out of 5' was read as 'out of paanch' (19 Dec)", () => {
    const said: string[] = [];
    const live = { open: () => ({ push: (t: string) => { said.push(t); }, flush() {}, finish() {}, close() {} }) };
    const voice = routedTtsStream(live, undefined, live), h = { audio() {}, done() {}, fail() {} };
    const speak = (speaker: string, language: string, t: string) => voice.open({ language, speaker, rate: 8000 }, h).push(t);
    speak(meera, "en-IN", "How would you rate the school out of 5?");
    speak(meera, "en-IN", "So that's 4 out of 5, right? Riyana, in Stage 2.");
    speak(prerna, "en-IN", "Out of 5?");
    expect(said).toEqual(["How would you rate the school out of five?", "So that's four out of five, right? Riyana, in Stage two.", "Out of 5?"]);
  });
  it("and on a sentence spoken on its own", async () => {
    const said: string[] = [];
    const tts: TtsProvider = { async synthesize(t) { said.push(t); return new Int16Array(1) as never; } };
    await routedTts(tts, tts).synthesize("Do you have 2 or 3 minutes?", { language: "en-IN", speaker: meera, rate: 8000 });
    expect(said).toEqual(["Do you have two or three minutes?"]);
  });
});
