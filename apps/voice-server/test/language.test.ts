import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CallEngine } from "../src/engine";
import { dropAcknowledgement, greetingLanguage, isGoAhead, leavesChosen, nextLanguage, spokenTelugu, preferredLanguage, requestedLanguage } from "../src/language";
import { ctx, fakes, feed, transport } from "./helpers";

describe("choosing the language", () => {
  const all = ["en", "hi", "te"];
  it("follows a full sentence, ignores short replies and unticked languages", () => {
    expect(nextLanguage(all, "నేను రేపు వస్తాను", "te-IN")).toBe("te");
    expect(nextLanguage(all, "ok fine", "en-IN")).toBeUndefined();
    expect(nextLanguage(all, "naan naalai varuven sir", "ta-IN")).toBeUndefined();
  });
  it("obeys a direct request", () => {
    expect(requestedLanguage("Can you speak in Telugu")).toBe("te");
    expect(requestedLanguage("Hindi please")).toBe("hi");
    expect(requestedLanguage("हिंदी में बोलिए")).toBe("hi");
    expect(requestedLanguage("my son studies Hindi at school")).toBeUndefined();
  });
  it("reads a contact's language column by name or code", () => {
    expect(preferredLanguage(all, "Telugu")).toBe("te");
    expect(preferredLanguage(all, "hi")).toBe("hi");
    expect(preferredLanguage(all, "French")).toBeUndefined();
  });
});

describe("in a call", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const run = async (languages: ("en" | "te")[]) => {
    const f = fakes({ replies: ["సరే."] }), asked: string[] = [], voiced: string[] = [], speakers: string[] = [];
    f.providers.stt = { transcribe: async (_p, _r, o) => { asked.push(o.language); return { text: "నేను రేపు వస్తాను", language: "te-IN" }; } };
    const speak = f.providers.tts.synthesize.bind(f.providers.tts);
    f.providers.tts = { synthesize: async (text, o, s) => { voiced.push(o.language); speakers.push(o.speaker); return speak(text, o, s); } };
    const engine = new CallEngine({ ctx: ctx({ languages }), providers: f.providers, transport: transport() });
    void engine.start(); await vi.advanceTimersByTimeAsync(500);
    feed(engine, "speech", 400); feed(engine, "silence", 800); await vi.advanceTimersByTimeAsync(1500);
    return { asked, voiced, speakers, last: f.chatCalls[0]!.at(-1)!.content };
  };

  it("opens in the first language, then answers in the caller's", async () => {
    const r = await run(["en", "te"]);
    expect(r.asked).toEqual(["unknown"]);
    expect(r.voiced).toEqual(["en-IN", "te-IN"]);
    expect(r.last).toContain("Reply in Telugu.");
    // Male in both, because Plivo's Telugu voices are male: Karan for English, Pavan for Telugu.
    expect(r.speakers).toEqual(["koyal:34AUgJTl9p1TLO99Mc7E", "koyal:cXEjlQTYG6DCOlWVjGe9"]);
  });
  it("stays put when only one language is ticked", async () => {
    const r = await run(["en"]);
    expect(r.asked).toEqual(["en-IN"]);
    expect(r.voiced).toEqual(["en-IN", "en-IN"]);
    expect(r.last).not.toContain("Reply in");
  });
});

describe("a place name is not a change of language", () => {
  const all = ["en", "hi", "te"], known = ["Manneguda", "Tukkuguda", "Vikarabad", "Sloka International School"];
  it("stays in English when the caller only names a campus", () => {
    expect(nextLanguage(all, "Manneguda", "te-IN", known)).toBeUndefined();
    expect(nextLanguage(all, "Manneguda campus", "te-IN", known)).toBeUndefined();
    expect(nextLanguage(all, "I will take Manneguda please", "te-IN", known)).toBeUndefined();
    expect(nextLanguage(all, "మన్నెగూడ", "te-IN", known)).toBeUndefined();
  });
  it("still follows a real Telugu sentence, with or without a campus name in it", () => {
    expect(nextLanguage(all, "నేను రేపు మన్నెగూడ వస్తాను", "te-IN", known)).toBe("te");
    expect(nextLanguage(all, "nenu repu vastanu andi", "te-IN", known)).toBe("te");
  });
  it("an explicit request always works", () => {
    expect(nextLanguage(all, "Telugu please", "en-IN", known)).toBe("te");
  });
});

describe("answering a which-one question", () => {
  const all = ["en", "hi", "te"], known = ["Manneguda", "Tukkuguda", "Vikarabad"];
  const asked = "Which campus is easier for you: Manneguda, Tukkuguda or Vikarabad?";
  it("an English speaker's campus, written by the recogniser in Telugu, does not switch", () => {
    expect(nextLanguage(all, "ఆ మొన్నే కూడా.", "te-IN", known, asked)).toBeUndefined();
  });
  it("a full Telugu sentence still switches", () => {
    expect(nextLanguage(all, "నాకు మన్నెగూడ క్యాంపస్ అయితే బాగుంటుంది అండి", "te-IN", known, asked)).toBe("te");
  });
});

describe("the last Plivo test call (9 Dec)", () => {
  const all = ["en", "hi", "te"];
  it("hears a request for a language with the ending joined on", () => {
    expect(requestedLanguage("Telugulo matladandi madam.")).toBe("te");
    expect(requestedLanguage("Nai Ma'am, samajh mein nahi aa raha. Telugu, Telugu, Telugu-లో చెప్పండి Ma'am")).toBe("te");
    expect(requestedLanguage("Aap Hindi mein baat kar sakte hain kya?")).toBe("hi");
    expect(requestedLanguage("Hindi Hindi mein bataiye Madam.")).toBe("hi");
    expect(requestedLanguage("English lo cheppandi")).toBe("en");
    expect(requestedLanguage("My son studies Hindi in school")).toBeUndefined();
  });
  it("does not take Hindi or Telugu in English letters for English", () => {
    expect(nextLanguage(all, "Kya hai Madam, bataiye?", "en-IN")).toBe("hi");
    expect(nextLanguage(all, "Sare pampeyandi andi, naaku cheppandi", "en-IN")).toBe("te");
    expect(nextLanguage(all, "Yes I am interested madam haan", "en-IN")).toBeUndefined();
    expect(nextLanguage(all, "Yes I am interested in the test", "en-IN")).toBe("en");
  });
});

describe("short replies (10 Dec calls)", () => {
  const all = ["en", "hi", "te"];
  it("two everyday Hindi or Telugu words switch, however short", () => {
    expect(nextLanguage(all, "Haan boliye.", "en-IN")).toBe("hi");
    expect(nextLanguage(all, "Avunu cheppandi", "en-IN")).toBe("te");
    expect(nextLanguage(all, "ఆ అవును", "te-IN")).toBe("te");
    expect(nextLanguage(all, "हाँ बोलिए", "hi-IN")).toBe("hi");
  });
  it("one word, or plain short English, does not", () => {
    expect(nextLanguage(all, "Haan.", "en-IN")).toBeUndefined();
    expect(nextLanguage(all, "Haan ji", "en-IN")).toBeUndefined();
    expect(nextLanguage(all, "Yes.", "en-IN")).toBeUndefined();
    expect(nextLanguage(all, "Phone number is.", "en-IN")).toBeUndefined();
    expect(nextLanguage(all, "అవును", "te-IN")).toBeUndefined();
  });
});

describe("leaving a language the person chose", () => {
  it("stays for mixed or short English replies", () => {
    expect(leavesChosen("en", "te", "They are second class.")).toBe(false);
    expect(leavesChosen("en", "te", "Okay.")).toBe(false);
    expect(leavesChosen("en", "te", "Okay send cheyandi, I am interested madam")).toBe(false);
    expect(leavesChosen(undefined, "te", "third class")).toBe(false);
    expect(leavesChosen("en", "te", "Ade ide number, same call, same number.")).toBe(false);
  });
  it("moves for another Indian language, a long plain-English reply, or a request", () => {
    expect(leavesChosen("hi", "te", "मैं उसका पापा बोल रहा हूँ")).toBe(true);
    expect(leavesChosen("te", "hi", "Sare andi, cheppandi")).toBe(true);
    expect(leavesChosen("en", "te", "Sorry, actually my wife handles all the school things")).toBe(true);
    expect(leavesChosen("en", "te", "English lo cheppandi")).toBe(true);
  });
});

describe("spoken Telugu (10 Dec calls)", () => {
  it("asks between two campuses with 'lekapote', never 'leka'", () => {
    expect(spokenTelugu("మీకు ఏ campus దగ్గరగా ఉంటుంది, Manneguda ఆ లేక Tukkuguda ఆ?")).toBe("మీకు ఏ campus దగ్గరగా ఉంటుంది, Manneguda ఆ, లేకపోతే Tukkuguda ఆ?");
    expect(spokenTelugu("ఈ రోజు లేక రేపు")).toBe("ఈ రోజు లేకపోతే రేపు");
  });
  it("turns an English opener into 'sare'", () => {
    expect(spokenTelugu("Noted అండి, Atif గారు.")).toBe("సరే అండి, Atif గారు.");
    expect(spokenTelugu("Perfect. మీ పేరు చెప్తారా?")).toBe("సరే. మీ పేరు చెప్తారా?");
    expect(spokenTelugu("Okay, got it. ఈ test ఏ school పిల్లలైనా రాయొచ్చు.")).toBe("సరే. ఈ test ఏ school పిల్లలైనా రాయొచ్చు.");
  });
  it("leaves English lines and other words alone", () => {
    expect(spokenTelugu("Perfect. Which campus is easier?")).toBe("Perfect. Which campus is easier?");
    expect(spokenTelugu("లేకపోతే పర్వాలేదు అండి")).toBe("లేకపోతే పర్వాలేదు అండి");
  });
});

describe("the first word says the language (Tukkuguda campaign, 10 Dec)", () => {
  const all = ["en", "hi", "te"];
  it("hears Hindi and Telugu one-word replies", () => {
    for (const t of ["Boliye.", "Ji ji, bolo.", "Hmm, boliye", "Boliye Madam.", "Kaun?", "बोलिए"]) expect(greetingLanguage(all, t.replace(/^Hmm, /, ""))).toBe("hi");
    for (const t of ["Cheppandi.", "చెప్పండి.", "Evaramma?", "Evaru?", "Haa cheppandi"]) expect(greetingLanguage(all, t)).toBe("te");
  });
  it("leaves English and ordinary replies alone", () => {
    for (const t of ["Hello.", "Yes.", "Okay.", "Who is this?", "Tell me", "Boliye what is this about"]) expect(greetingLanguage(all, t)).toBeUndefined();
  });
});

describe("no 'sare andi' after a mere 'cheppandi' (10 Dec)", () => {
  it("knows a go-ahead from an answer", () => {
    for (const t of ["Cheppandi.", "Namaskaram, cheppandi.", "Boliye ji", "Hello.", "Haa cheppandi madam", "చెప్పండి"]) expect(isGoAhead(t)).toBe(true);
    for (const t of ["Yes.", "Levu.", "4th class", "Cheppandi, maa abbayi 4th class"]) expect(isGoAhead(t)).toBe(false);
  });
  it("drops the opening acknowledgement only", () => {
    expect(dropAcknowledgement("సరే అండి, నేను Sloka School నుంచి Priya ని.")).toBe("నేను Sloka School నుంచి Priya ని.");
    expect(dropAcknowledgement("సరే అండి. Nenu Sloka School nunchi Priya.")).toBe("Nenu Sloka School nunchi Priya.");
    expect(dropAcknowledgement("అర్థమైంది అండి. Sloka School నుంచి Abhiram అండి.")).toBe("Sloka School నుంచి Abhiram అండి.");
    expect(dropAcknowledgement("Arthamaindi andi. Sloka School nunchi Abhiram andi.")).toBe("Sloka School nunchi Abhiram andi.");
    expect(dropAcknowledgement("Thank you andi! Mee pillalu e class?")).toBe("Thank you andi! Mee pillalu e class?");
    expect(dropAcknowledgement("అవునా అండి. ఈ call record అవుతుంది.")).toBe("ఈ call record అవుతుంది.");
    expect(dropAcknowledgement("Okay, I'm Priya from Sloka School.")).toBe("I'm Priya from Sloka School.");
    expect(dropAcknowledgement("నేను Priya ని.")).toBe("నేను Priya ని.");
  });
});

describe("Telugu written in English letters is not English", () => {
  const all = ["te", "en", "hi"];
  it("stays in Telugu, whatever the recogniser calls it", () => {
    for (const t of ["Adigi cheptanandi valla daddy-ni.", "Ha e padena va.", "Mahesh Yadav Thare.", "Online-లా లేకపోతే అక్కడికి వచ్చా?"])
      expect(nextLanguage(all, t, "en-IN"), t).not.toBe("en");
  });
  it("still moves to English for real English", () => {
    for (const t of ["Who is this calling me?", "Please stay on the line.", "I stay in the old city."])
      expect(nextLanguage(all, t, "en-IN"), t).toBe("en");
  });
});
