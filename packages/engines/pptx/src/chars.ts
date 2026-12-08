/**
 * Characters of a run → real Unicode. PowerPoint stores a symbol-font character either as a private-use code
 * U+F0xx (its glyph code in the font, with `a:sym` naming the font) or, in a run whose Latin font *is* a symbol font,
 * as a plain ASCII code ("s" in Symbol is σ). Both go through the PDF engine's Symbol table; Wingdings goes through a
 * small table of the glyphs decks use, and anything still private-use is dropped: no PUA character reaches the output.
 */
import { isSymbolFontName, normalizeChars, SYMBOL_TO_UNICODE, WINGDINGS_OTHER } from '@univerter/engine-pdf-md/shared';

/** Wingdings glyphs worth keeping as text (bullets, arrows, checks, faces). Codes are the low byte of U+F0xx. */
const WINGDINGS: Record<number, string> = {
	...WINGDINGS_OTHER,
	0x4b: '😐',
	0x6c: '●',
	0x6e: '■',
	0x6f: '□',
	0x71: '❑',
	0x75: '◆',
	0x76: '❖',
	0x9f: '•',
	0xa7: '▪',
	0xa8: '◻',
	0xd8: '➢',
	0xe0: '→',
	0xe8: '➔',
	0xef: '⇦',
	0xf0: '⇨',
	0xfb: '✗',
	0xfc: '✓',
	0xfd: '☒',
	0xfe: '☑'
};

const isWingdings = (f: string | undefined) => !!f && /^(wingdings|webdings)/i.test(f.trim());
/** Adobe Symbol proper (and its clones): its ASCII codes are Greek letters and math signs. */
const isSymbol = (f: string | undefined) => !!f && isSymbolFontName(f.trim()) && !/wingdings|opensymbol/i.test(f);

/** Map a run's text to Unicode using its Latin typeface and its `a:sym` typeface. */
export function mapRunText(text: string, font: string, sym?: string): string {
	let out = '';
	for (const ch of text) {
		const cp = ch.codePointAt(0)!;
		if (cp >= 0xf000 && cp <= 0xf0ff) {
			const code = cp & 0xff;
			const face = sym ?? font;
			if (isWingdings(face)) out += /^wingdings$/i.test(face.trim()) ? (WINGDINGS[code] ?? '') : '';
			else out += SYMBOL_TO_UNICODE[code] ?? '';
			continue;
		}
		if (cp >= 0x20 && cp <= 0xff && cp !== 0x20) {
			if (isSymbol(font)) {
				out += SYMBOL_TO_UNICODE[cp] ?? ch;
				continue;
			}
			if (isWingdings(font)) {
				out += /^wingdings$/i.test(font.trim()) ? (WINGDINGS[cp] ?? '') : '';
				continue;
			}
		}
		if (cp >= 0xe000 && cp <= 0xf8ff) continue;
		out += ch;
	}
	return normalizeChars(out);
}

/** Map one character code of a metafile text record in a symbol-encoded font. */
export function mapSymbolByte(code: number, face: string): string {
	if (isWingdings(face)) return /^wingdings$/i.test(face.trim()) ? (WINGDINGS[code] ?? '') : '';
	return SYMBOL_TO_UNICODE[code] ?? String.fromCharCode(code);
}

/** Fonts whose 8-bit codes are not Latin-1 (Symbol, Wingdings, MT Extra…). */
export function symbolEncoded(face: string): boolean {
	return isSymbol(face) || isWingdings(face) || /^(?:mt extra|euclid symbol|euclid extra|euclid math)/i.test(face.trim());
}
