Noto Sans fonts (SIL Open Font License 1.1, https://openfontlicense.org), from https://github.com/notofonts.

- `NotoSansLatin-*.ttf`: Noto Sans subset to Basic Latin, Latin-1, dashes/quotes and the rupee sign (U+20B9).
- `NotoSansDevanagari-*.ttf`, `NotoSansTelugu-*.ttf`: full glyph sets, hinting removed.

`scripts-build.mjs` turns these files into `src/fonts.generated.ts` (base64), so serverless bundles never need to read font files from disk.
Re-run it after replacing a font.
