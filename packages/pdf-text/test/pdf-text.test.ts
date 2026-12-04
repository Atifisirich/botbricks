import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { drawText, fit, loadPdfFonts, runs, scriptOf, widthOf, wrap } from "../src/index";

const fontNames = async (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes).match(/BBNOTO\+[A-Za-z-]+/g) ?? [];

describe("pdf-text", () => {
  it("classifies scripts", () => {
    expect(scriptOf("a")).toBe("latin"); expect(scriptOf("₹")).toBe("latin");
    expect(scriptOf("र")).toBe("deva"); expect(scriptOf("ా")).toBe("telu");
    expect(scriptOf(" ")).toBeNull(); expect(scriptOf("5")).toBeNull();
  });
  it("embeds only the fonts the text needs", async () => {
    const plain = await PDFDocument.create();
    const f1 = await loadPdfFonts(plain, "Fee due ₹1,200.00");
    expect(f1.deva).toBeUndefined(); expect(f1.telu).toBeUndefined();
    const mixed = await PDFDocument.create();
    const f2 = await loadPdfFonts(mixed, "राम / రాము");
    expect(widthOf("శ్రీ", 12, f2)).toBeGreaterThan(5); // null mark anchors in Noto Sans Telugu must not crash
    expect(f2.deva).toBeDefined(); expect(f2.telu).toBeDefined();
  });
  it("splits mixed text into script runs and keeps spaces/digits with their neighbours", async () => {
    const doc = await PDFDocument.create(); const f = await loadPdfFonts(doc, "राम రాము");
    expect(runs("Parent: राम कुमार, 12 Rs", f).map(r => r.script)).toEqual(["latin", "deva", "latin"]);
    expect(runs("రాము గారు", f)).toEqual([{ text: "రాము గారు", script: "telu" }]);
    expect(runs("hi 😀", f).map(r => r.text).join("")).toBe("hi ?");
  });
  it("falls back to ? only when the script font was not loaded", async () => {
    const doc = await PDFDocument.create(); const f = await loadPdfFonts(doc, "latin only");
    expect(runs("राम", f).map(r => r.text).join("")).toBe("???");
  });
  it("draws Hindi, Telugu and ₹ without substitution, deterministically", async () => {
    const make = async () => {
      const doc = await PDFDocument.create(); doc.setCreationDate(new Date(0)); doc.setModificationDate(new Date(0));
      const text = "विद्यार्थी: श्री राम रेड्डी · విద్యార్థి: శ్రీ రాము, రంగారెడ్డి జిల్లా · ₹12,34,567.00";
      const f = await loadPdfFonts(doc, text); const page = doc.addPage();
      const w = drawText(page, text, { x: 40, y: 700, size: 12, fonts: f });
      expect(w).toBeGreaterThan(100);
      drawText(page, text, { x: 550, y: 680, size: 12, fonts: f, bold: true, right: true });
      return doc.save({ useObjectStreams: false });
    };
    const a = await make(), b = await make();
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    const names = await fontNames(a);
    expect(names.some(x => x.endsWith("NotoSans-Regular"))).toBe(true);
    // Indic runs are drawn as outlines, not as an embedded font
    expect(names.some(x => /Devanagari|Telugu/.test(x))).toBe(false);
    expect(a.length).toBeGreaterThan(20_000);
  });
  it("fits and wraps by measured width", async () => {
    const doc = await PDFDocument.create(); const f = await loadPdfFonts(doc, "");
    const long = "A very long line of text that will not fit in a small box";
    const cut = fit(long, 100, 10, f);
    expect(cut.endsWith("…")).toBe(true); expect(widthOf(cut, 10, f)).toBeLessThanOrEqual(100);
    const lines = wrap(long, 120, 10, f);
    expect(lines.length).toBeGreaterThan(1); for (const l of lines) expect(widthOf(l, 10, f)).toBeLessThanOrEqual(120);
  });
});
