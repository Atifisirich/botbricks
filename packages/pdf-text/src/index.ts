// fontkit's Indic/Universal shapers are generator-based and expect the global regenerator runtime.
import "regenerator-runtime/runtime.js";
import fontkit from "@pdf-lib/fontkit";
import type { Color, PDFDocument, PDFFont, PDFPage } from "pdf-lib";
import * as F from "./fonts.generated";

/**
 * Text for PDFs in English, Hindi and Telugu. The built-in PDF fonts only know Latin-1, so names like "राम" or "రాము" used to print as "?".
 *
 * - Latin (and ₹): a Noto Sans subset embedded as a normal PDF font, so it stays selectable/searchable.
 * - Devanagari / Telugu: shaped by fontkit with the font's full GSUB + GPOS rules (conjuncts, vowel-sign reordering, mark placement) and
 *   drawn as glyph outlines. pdf-lib's own text drawing ignores GPOS offsets, which detaches vowel signs, so outlines are the only way to
 *   print these scripts correctly. Trade-off: Indic words in the PDF are not selectable as text.
 *
 * Strings are split into runs by script. Characters no font covers (e.g. emoji) become "?".
 */
export type Script = "latin" | "deva" | "telu";
type FkFont = any; // fontkit's types are not published for @pdf-lib/fontkit
export interface PdfFonts { latin: PDFFont; latinBold: PDFFont; deva?: FkFont; devaBold?: FkFont; telu?: FkFont; teluBold?: FkFont }

const DEVA = /[ऀ-ॿ꣠-ꣿ᳐-᳿]/;
const TELU = /[ఀ-౿]/;
/** Spaces, joiners, digits and common punctuation: they stay in the run around them when that font has the glyph. */
const NEUTRAL = /[\s​-‍.,;:!?()\-'"/0-9]/;
/** What the Latin subset covers (see README). */
const LATIN_OK = /[\x20-\x7E\xA0-\xFF–—‘-”•…₹−]/;

export function scriptOf(ch: string): Script | null {
  if (DEVA.test(ch)) return "deva";
  if (TELU.test(ch)) return "telu";
  if (NEUTRAL.test(ch)) return null;
  return "latin";
}

const b64 = (s: string) => Uint8Array.from(Buffer.from(s, "base64"));
/** Fixed names (not pdf-lib's random suffix) keep re-rendered PDFs byte-identical. */
const embed = (doc: PDFDocument, data: string, customName: string) => doc.embedFont(b64(data), { customName });

/** Parsed Indic fonts are shared across documents (they are only read). */
const fk: Partial<Record<"deva" | "devaBold" | "telu" | "teluBold", FkFont>> = {};
const fkFont = (k: keyof typeof fk, data: string) => (fk[k] ??= fontkit.create(b64(data) as any));

/** Prepare fonts for `sample` (pass the text the document will draw, or call again with more text and the fonts you have). */
export async function loadPdfFonts(doc: PDFDocument, sample = "", have?: PdfFonts): Promise<PdfFonts> {
  doc.registerFontkit(fontkit);
  const f: PdfFonts = have ?? { latin: await embed(doc, F.NotoSansLatin_Regular, "BBNOTO+NotoSans-Regular"), latinBold: await embed(doc, F.NotoSansLatin_Bold, "BBNOTO+NotoSans-Bold") };
  if (!f.deva && DEVA.test(sample)) { f.deva = fkFont("deva", F.NotoSansDevanagari_Regular); f.devaBold = fkFont("devaBold", F.NotoSansDevanagari_Bold); }
  if (!f.telu && TELU.test(sample)) { f.telu = fkFont("telu", F.NotoSansTelugu_Regular); f.teluBold = fkFont("teluBold", F.NotoSansTelugu_Bold); }
  return f;
}

function indicFont(f: PdfFonts, s: "deva" | "telu", bold: boolean): FkFont | undefined {
  return s === "deva" ? (bold ? f.devaBold : f.deva) : (bold ? f.teluBold : f.telu);
}

/** Split into same-script runs (NFC first). Neutral characters join the run around them when its font has them. */
export function runs(text: string, f: PdfFonts): { text: string; script: Script }[] {
  const out: { text: string; script: Script }[] = [];
  let cur: { text: string; script: Script } | null = null; let pending = "";
  const start = (s: Script, ch: string) => { cur = { text: pending + ch, script: s }; pending = ""; out.push(cur); };
  for (const raw of Array.from(text.normalize("NFC").replace(/[\r\n\t]+/g, " "))) {
    let s = scriptOf(raw); let ch = raw;
    if (s === "deva" || s === "telu") {
      if (!indicFont(f, s, false)) { s = "latin"; ch = "?"; }
    }
    if (s === null) {
      const c = cur as { text: string; script: Script } | null;
      if (!c) { pending += ch; continue; }
      if (c.script === "latin" || indicFont(f, c.script, false)?.hasGlyphForCodePoint(ch.codePointAt(0)!)) { c.text += ch; continue; }
      start("latin", ch); continue; // e.g. a digit the Telugu font lacks
    }
    if (s === "latin" && !LATIN_OK.test(ch)) ch = "?";
    if (cur && (cur as { script: Script }).script === s) { (cur as { text: string }).text += ch; continue; }
    start(s, ch);
  }
  if (pending) out.push({ text: pending, script: "latin" });
  return out;
}

/** fontkit layout with full positioning; Noto Sans Telugu has null mark anchors that crash fontkit's GPOS, so retry without mark features. */
function layout(font: FkFont, text: string) {
  try { return font.layout(text); }
  catch { return font.layout(text, { mark: false, mkmk: false, abvm: false, blwm: false }); }
}

function runWidth(r: { text: string; script: Script }, size: number, f: PdfFonts, bold: boolean): number {
  if (r.script === "latin") return (bold ? f.latinBold : f.latin).widthOfTextAtSize(r.text, size);
  const font = indicFont(f, r.script, bold)!;
  const g = layout(font, r.text);
  return g.positions.reduce((w: number, p: { xAdvance: number }) => w + p.xAdvance, 0) * (size / font.unitsPerEm);
}

export function widthOf(text: string, size: number, f: PdfFonts, bold = false): number {
  return runs(text, f).reduce((w, r) => w + runWidth(r, size, f, bold), 0);
}

/** Draw mixed-script text with its baseline at (x, y). `right: true` treats x as the right edge. Returns the drawn width. */
export function drawText(page: PDFPage, text: string, o: { x: number; y: number; size: number; fonts: PdfFonts; bold?: boolean; color?: Color; right?: boolean }): number {
  const bold = !!o.bold; const parts = runs(text, o.fonts);
  const widths = parts.map(r => runWidth(r, o.size, o.fonts, bold));
  const total = widths.reduce((a, b) => a + b, 0);
  let x = o.right ? o.x - total : o.x;
  parts.forEach((r, i) => {
    if (r.script === "latin") page.drawText(r.text, { x, y: o.y, size: o.size, font: bold ? o.fonts.latinBold : o.fonts.latin, color: o.color });
    else {
      const font = indicFont(o.fonts, r.script, bold)!; const scale = o.size / font.unitsPerEm;
      const run = layout(font, r.text); let pen = 0;
      run.glyphs.forEach((g: any, j: number) => {
        const p = run.positions[j];
        // Font outlines are y-up; pdf-lib's SVG paths are y-down from (x, y), so flip vertically.
        const d = g.path.scale(1, -1).toSVG();
        if (d) page.drawSvgPath(d, { x: x + (pen + p.xOffset) * scale, y: o.y + p.yOffset * scale, scale, color: o.color, borderWidth: 0 });
        pen += p.xAdvance;
      });
    }
    x += widths[i]!;
  });
  return total;
}

/** Cut text so it fits `maxWidth`, adding "…" when shortened. */
export function fit(text: string, maxWidth: number, size: number, f: PdfFonts, bold = false): string {
  if (widthOf(text, size, f, bold) <= maxWidth) return text;
  const chars = Array.from(text);
  let lo = 0, hi = chars.length;
  while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (widthOf(chars.slice(0, mid).join("") + "…", size, f, bold) <= maxWidth) lo = mid; else hi = mid - 1; }
  return chars.slice(0, lo).join("") + "…";
}

/** Word-wrap to lines no wider than `width`. */
export function wrap(text: string, width: number, size: number, f: PdfFonts, bold = false): string[] {
  const lines: string[] = []; let line = "";
  for (const w of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${w}` : w;
    if (line && widthOf(next, size, f, bold) > width) { lines.push(line); line = w; } else line = next;
  }
  return line ? [...lines, line] : lines;
}
