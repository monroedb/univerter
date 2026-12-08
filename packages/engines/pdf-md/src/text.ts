/**
 * Character-level clean-up: Symbol/Wingdings glyph mapping by font, ligatures, math alphanumerics, whitespace,
 * and consistent quotes. Pure functions, no pdf.js.
 */
import { SYMBOL_TO_UNICODE, WINGDINGS_BULLETS, WINGDINGS_OTHER } from './symbol-font-map.ts';
import type { FontInfo } from './types.ts';

/** The bullet character every bullet glyph is normalised to before list detection. */
export const BULLET = '•';

/** Characters that act as a list bullet when they are the whole first run of a line. */
export const BULLET_CHARS = new Set([
	'•', '◦', '▪', '▫', '■', '□', '●', '○', '◆', '◇', '❖', '➢', '➤', '►', '▶', '▸', '‣', '⁃', '✓', '✔', '✗', '☐', '☑',
	'❑', '❒', '⬥', '⦿', '⦾', '∙', '·', '–', '—', '-', '*', '→', '⇒', '➔', 'o', '§'
]);

const PUA_LO = 0xe000;
const PUA_HI = 0xf8ff;
const isPua = (cp: number) => cp >= PUA_LO && cp <= PUA_HI;

/** Codes (low byte of U+F0xx) used as bullets by Wingdings / OpenSymbol (see symbol-font-map.ts). */
function isBulletCode(code: number): boolean {
	return WINGDINGS_BULLETS[code] !== undefined;
}

/**
 * Map one text run to real Unicode, using its font. Symbol-family fonts map U+F0xx (and raw low codes pdf.js left
 * untouched) through the Adobe Symbol table; Wingdings / OpenSymbol bullet codes become "•" when the run is a lone
 * glyph. Leftover private-use characters are dropped: zero PUA may reach the output.
 */
export function mapItemText(str: string, font: FontInfo): string {
	const wingdings = /wingdings|webdings/i.test(font.name);
	const lone = [...str.trim()].length === 1;
	let out = '';
	for (const ch of str) {
		const cp = ch.codePointAt(0)!;
		const pua = cp >= 0xf000 && cp <= 0xf0ff;
		if (pua || (font.symbol && cp >= 0x20 && cp <= 0xff && cp !== 0x20)) {
			const code = cp & 0xff;
			if (wingdings) {
				if (isBulletCode(code) || lone) {
					out += WINGDINGS_OTHER[code] ?? BULLET;
					continue;
				}
				out += WINGDINGS_OTHER[code] ?? '';
				continue;
			}
			// Adobe Symbol proper (SymbolMT, StandardSymbolsPS): its own table wins, so bracket pieces ⎝ ⎦ (codes that are
			// bullets in Wingdings) stay brackets; OpenSymbol / Wingdings-like fonts use the bullet table
			const adobeSymbol = /symbol/i.test(font.name) && !/opensymbol/i.test(font.name) && SYMBOL_TO_UNICODE[code] !== undefined;
			if (pua && !adobeSymbol && isBulletCode(code) && (lone || SYMBOL_TO_UNICODE[code] === undefined)) {
				// OpenSymbol / Symbol bullets (U+F096, U+F0A7, U+F0D8...) and unknown Wingdings-like glyphs
				out += BULLET;
				continue;
			}
			if (pua) {
				const s = SYMBOL_TO_UNICODE[code];
				if (s !== undefined) {
					out += s;
					continue;
				}
				continue; // unknown PUA glyph: drop
			}
			// Symbol font but pdf.js gave a low code: only map when the table maps it to something different
			// (letters → Greek); keep digits, punctuation and spaces as they are.
			if (/[A-Za-z]/.test(ch) && font.symbol && !/opensymbol/i.test(font.name)) {
				const s = SYMBOL_TO_UNICODE[code];
				out += s ?? ch;
				continue;
			}
			out += ch;
			continue;
		}
		if (isPua(cp)) continue; // other private-use glyphs: unreadable boxes, drop
		out += ch;
	}
	return normalizeChars(out);
}

const LIGATURES: Record<string, string> = {
	'ﬀ': 'ff', 'ﬁ': 'fi', 'ﬂ': 'fl', 'ﬃ': 'ffi', 'ﬄ': 'ffl', 'ﬅ': 'st', 'ﬆ': 'st',
	'Ĳ': 'IJ', 'ĳ': 'ij', 'Œ': 'Œ', 'œ': 'œ'
};

/** Ligatures, mathematical alphanumerics (Cambria Math 𝐹𝑉 → FV), odd spaces and control characters. */
export function normalizeChars(s: string): string {
	let out = '';
	const chars = [...s];
	for (let k = 0; k < chars.length; k++) {
		const ch = chars[k]!;
		const cp = ch.codePointAt(0)!;
		if (cp < 0x20 && ch !== '\t') continue;
		if (cp === 0x7f || (cp >= 0x80 && cp < 0xa0)) continue;
		const lig = cp >= 0xfb00 && cp <= 0xfb06 ? LIGATURES[ch] : undefined;
		if (lig) {
			out += lig;
			continue;
		}
		if (cp >= 0x1d400 && cp <= 0x1d7ff) {
			out += ch.normalize('NFKC');
			continue;
		}
		if (cp === 0x210e) {
			out += 'h'; // PLANCK CONSTANT, used as math-italic h
			continue;
		}
		// a no-break space (U+00A0, U+202F) before ? ! : ; » or after « is French typesetting: keep it as it is
		if ((cp === 0xa0 || cp === 0x202f) && (/^[?!:;»]$/.test(chars[k + 1] ?? '') || chars[k - 1] === '«')) {
			out += ch;
			continue;
		}
		if (ch === '\t' || cp === 0xa0 || (cp >= 0x2000 && cp <= 0x200a) || cp === 0x202f || cp === 0x205f || cp === 0x3000) {
			out += ' ';
			continue;
		}
		if (cp === 0x200b || cp === 0x200c || cp === 0x200d || cp === 0x2060 || cp === 0xfeff) continue;
		out += ch;
	}
	return out;
}

/** True when the text is nothing but a bullet glyph. */
export function isBulletGlyph(s: string): boolean {
	const t = s.trim();
	return t.length > 0 && [...t].length === 1 && BULLET_CHARS.has(t);
}

/**
 * Make quotes consistent across a document: when it uses curly quotes anywhere, straight ones become curly
 * (contextually); otherwise everything stays straight. Applied to finished plain text, not to Markdown syntax.
 */
export function unifyQuotes(text: string, curly: boolean): string {
	if (!curly) return text.replace(/[‘’‚‛]/g, "'").replace(/[“”„‟]/g, '"');
	return text
		.replace(/(^|[\s([{—–/-])'(?=\S)/g, '$1‘')
		.replace(/'/g, '’')
		.replace(/(^|[\s([{—–/-])"(?=\S)/g, '$1“')
		.replace(/"/g, '”');
}

/** Collapse runs of whitespace to one space and trim. */
export function collapseWs(s: string): string {
	return s.replace(/\s+/g, ' ').trim();
}
