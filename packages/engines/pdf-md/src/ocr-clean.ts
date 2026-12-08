/**
 * OCR clean-up (iteration 4, D18 3): OCR'd words are checked against the words of the same PDF's real text layer
 * (plus a few function words of the OCR language). Never subject-specific: no course vocabulary, no symbol fixes.
 * Only OCR'd words are touched, never the PDF's own text.
 *
 * For an OCR'd word that is not in the lexicon:
 *  - **joins**: split it in two when both parts are known and one is a short function word ("ofa" → "of a",
 *    "inthe" → "in the"), and only one such split exists;
 *  - **misreads**: replace it by the single closest lexicon word, at edit distance 1 (2 for words of 8+ letters),
 *    where typical OCR confusions (rn/m, cl/d, vv/w, l/1/I, O/0, e/c, ’/') cost half an edit. A plain edit needs a
 *    low-confidence word and a candidate seen at least twice in the real text; a confusion-only edit needs the word
 *    to be below 92 % confidence. Ties, inflections ("returns" when only "return" is known) and candidates that just
 *    add or drop letters at either end are left alone.
 * Words with digits, math symbols, URLs and e-mail addresses are never touched; case and punctuation are kept.
 * Conservative on purpose: a wrong correction is worse than a leftover typo.
 */
import { EN_WORDS, FR_WORDS } from './lang.ts';
import type { OcrResult, OcrWord } from './ocr.ts';
import type { PageData } from './types.ts';

/** Very common function words per OCR language (tesseract codes), added to the document's own words. */
const FUNCTION_WORDS: Record<string, readonly string[]> = {
	eng: [...EN_WORDS, 'a', 'i', 'an', 'if', 'so', 'no', 'up', 'out', 'all', 'any', 'each', 'other', 'another', 'more', 'most', 'some', 'such', 'only', 'also', 'but', 'its', 'our', 'your', 'his', 'her', 'them', 'him', 'she', 'he', 'me', 'my', 'us', 'who', 'whom', 'where', 'while', 'about', 'after', 'before', 'over', 'under', 'between', 'through', 'per', 'via', 'cannot', 'onto', 'upon', 'within', 'without'],
	fra: [...FR_WORDS, 'à', 'a', 'y', 'en', 'de', 'ne', 'se', 'si', 'on', 'je', 'tu', 'ils', 'elles', 'mon', 'ma', 'mes', 'ton', 'ta', 'tes', 'notre', 'votre', 'nos', 'vos', 'leurs', 'comme', 'entre', 'sans', 'sous', 'vers', 'chez', 'aussi', 'donc', 'car', 'ni', 'quand'],
	spa: ['el', 'la', 'los', 'las', 'de', 'del', 'y', 'a', 'en', 'un', 'una', 'que', 'es', 'por', 'para', 'con', 'no', 'se', 'su', 'sus', 'al', 'lo', 'como', 'más', 'o', 'pero', 'son', 'sin', 'sobre', 'entre'],
	deu: ['der', 'die', 'das', 'und', 'in', 'zu', 'den', 'von', 'mit', 'ist', 'des', 'sich', 'nicht', 'ein', 'eine', 'auf', 'für', 'im', 'dem', 'es', 'an', 'auch', 'als', 'oder', 'aus', 'bei', 'nach', 'wird', 'sind', 'am'],
	ita: ['il', 'la', 'le', 'lo', 'gli', 'di', 'e', 'a', 'in', 'un', 'una', 'che', 'per', 'con', 'non', 'del', 'della', 'si', 'da', 'al', 'è', 'sono', 'come', 'più', 'o', 'ma', 'su', 'nel', 'tra'],
	por: ['o', 'a', 'os', 'as', 'de', 'do', 'da', 'e', 'em', 'um', 'uma', 'que', 'para', 'com', 'não', 'no', 'na', 'por', 'se', 'é', 'ao', 'mais', 'como', 'mas', 'dos', 'das', 'seu', 'sua', 'ou', 'são'],
	nld: ['de', 'het', 'een', 'en', 'van', 'in', 'is', 'op', 'te', 'dat', 'die', 'voor', 'met', 'zijn', 'niet', 'aan', 'er', 'om', 'ook', 'als', 'bij', 'of', 'door', 'naar', 'maar', 'tot', 'uit', 'wordt', 'worden', 'deze']
};

export interface Lexicon {
	/** Lower-case word → count in the real text (function words count as 2). */
	words: Map<string, number>;
	/** Short function words (≤ 2 letters) that may be glued to a neighbour ("of", "a", "in"). */
	glue: Set<string>;
}

const WORD = /[\p{L}]+(?:['’][\p{L}]+)*/gu;

/** The lexicon: every word of the document's real text (not OCR), plus the OCR language's function words. */
export function buildLexicon(pages: readonly PageData[], ocrLanguage = 'eng'): Lexicon {
	const words = new Map<string, number>();
	for (const p of pages)
		for (const it of p.items) {
			if (it.font.name === 'OCR') continue;
			for (const w of it.str.toLowerCase().match(WORD) ?? []) words.set(w, (words.get(w) ?? 0) + 1);
		}
	const fn = FUNCTION_WORDS[ocrLanguage.split('+')[0]!] ?? [];
	for (const w of fn) words.set(w, Math.max(2, words.get(w) ?? 0));
	return { words, glue: new Set(fn.filter((w) => w.length <= 2)) };
}

export interface Correction {
	page: number;
	before: string;
	after: string;
	conf: number;
}

/* ---- weighted edit distance ---- */

const CONFUSED = new Set(['l|1', 'l|i', 'i|1', 'o|0', 'e|c', "’|'"]);
const confused = (a: string, b: string) => CONFUSED.has(`${a}|${b}`) || CONFUSED.has(`${b}|${a}`);
/** Multi-letter confusions: two letters read for one (or one for two). */
const PAIRS: Array<[string, string]> = [
	['rn', 'm'],
	['cl', 'd'],
	['vv', 'w'],
	['ri', 'n'],
	['li', 'h']
];

/**
 * Edit distance (lower-case) where OCR confusions cost 0.5 and a transposition 1. Returns the cost and whether the
 * path used a plain edit (cost 1 step). Stops early past `max`.
 */
export function ocrDistance(a: string, b: string, max = 2): { cost: number; plain: boolean } {
	const n = a.length;
	const m = b.length;
	if (Math.abs(n - m) > 2 * max) return { cost: Infinity, plain: true };
	const D: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(Infinity));
	const P: boolean[][] = Array.from({ length: n + 1 }, () => new Array<boolean>(m + 1).fill(false));
	D[0]![0] = 0;
	for (let i = 0; i <= n; i++) {
		let rowMin = Infinity;
		for (let j = 0; j <= m; j++) {
			if (i === 0 && j === 0) continue;
			let best = Infinity;
			let plain = false;
			const take = (c: number, p: boolean) => {
				if (c < best || (c === best && !p && plain)) ((best = c), (plain = p));
			};
			if (i > 0) take(D[i - 1]![j]! + 1, true);
			if (j > 0) take(D[i]![j - 1]! + 1, true);
			if (i > 0 && j > 0) {
				const x = a[i - 1]!;
				const y = b[j - 1]!;
				if (x === y) take(D[i - 1]![j - 1]!, P[i - 1]![j - 1]!);
				else if (confused(x, y)) take(D[i - 1]![j - 1]! + 0.5, P[i - 1]![j - 1]!);
				else take(D[i - 1]![j - 1]! + 1, true);
				if (i > 1 && j > 1 && x === b[j - 2] && a[i - 2] === y) take(D[i - 2]![j - 2]! + 1, true);
			}
			for (const [two, one] of PAIRS) {
				if (i > 1 && j > 0 && a.slice(i - 2, i) === two && b[j - 1] === one) take(D[i - 2]![j - 1]! + 0.5, P[i - 2]![j - 1]!);
				if (j > 1 && i > 0 && b.slice(j - 2, j) === two && a[i - 1] === one) take(D[i - 1]![j - 2]! + 0.5, P[i - 1]![j - 2]!);
			}
			D[i]![j] = best;
			P[i]![j] = plain;
			if (best < rowMin) rowMin = best;
		}
		if (i > 0 && rowMin > max) return { cost: Infinity, plain: true };
	}
	return { cost: D[n]![m]!, plain: P[n]![m]! };
}

/* ---- per word ---- */

const SKIP = /[\d@/\\=+<>^~_#%$€£∑∫√≤≥±×÷|{}*]|:\/\/|www\./;

/** Case of `orig` applied to `word`. */
function withCase(orig: string, word: string): string {
	if (orig.length > 1 && orig === orig.toUpperCase() && orig !== orig.toLowerCase()) return word.toUpperCase();
	if (orig[0] && orig[0] === orig[0].toUpperCase() && orig[0] !== orig[0].toLowerCase()) return word[0]!.toUpperCase() + word.slice(1);
	return word;
}

/** Known: in the lexicon, an inflection of a lexicon word ("returns", "priced", "pricing"), or a contraction of one. */
function known(lex: Lexicon, w: string): boolean {
	if (lex.words.has(w)) return true;
	const apo = /^([\p{L}]+)['’][\p{L}]{1,2}$/u.exec(w);
	if (apo && lex.words.has(apo[1]!)) return true;
	for (const suf of ['s', 'es', 'ed', 'd', 'ing', 'ly', "'s", '’s', 'er', 'ers'])
		if (w.length > suf.length + 2 && w.endsWith(suf)) {
			const base = w.slice(0, -suf.length);
			if (lex.words.has(base) || lex.words.has(base + 'e')) return true;
		}
	return false;
}

/**
 * The single split of a glued word into a short function word and a word: "of" + "the", "in" + "the", or two
 * function words of which one is a single letter that is a word on its own ("of" + "a"). Two short words ("me" +
 * "an") or a stray letter ("on" + "e") are never a split: real words look like that.
 */
function splitJoin(lex: Lexicon, w: string): [string, string] | null {
	let found: [string, string] | null = null;
	for (let i = 1; i < w.length; i++) {
		const a = w.slice(0, i);
		const b = w.slice(i);
		const ok = (x: string, y: string) => lex.glue.has(x) && (y.length >= 3 ? lex.words.has(y) : x.length === 2 && y.length === 1 && lex.glue.has(y));
		if (!ok(a, b) && !ok(b, a)) continue;
		if (found) return null;
		found = [a, b];
	}
	return found;
}

/** The closest lexicon word, when there is exactly one best and it is close enough. */
function closest(lex: Lexicon, w: string, conf: number): string | null {
	if (w.length < 4) return null;
	const max = w.length >= 8 ? 2 : 1;
	let best: { word: string; cost: number; plain: boolean } | null = null;
	let tie = false;
	for (const [cand, count] of lex.words) {
		if (cand.length < 3 || Math.abs(cand.length - w.length) > max * 2) continue;
		// adding or dropping letters at an end is how inflections and compounds differ, not how OCR misreads
		if (cand.startsWith(w) || w.startsWith(cand) || cand.endsWith(w) || w.endsWith(cand)) continue;
		const d = ocrDistance(w, cand, max);
		if (d.cost > max) continue;
		if (d.plain && (count < 2 || conf >= 75)) continue;
		if (!d.plain && conf >= 92) continue;
		if (!best || d.cost < best.cost) {
			best = { word: cand, cost: d.cost, plain: d.plain };
			tie = false;
		} else if (d.cost === best.cost) tie = true;
	}
	return best && !tie ? best.word : null;
}

/** Correct one OCR word's text; null when it stays as it is. */
export function correctWord(lex: Lexicon, text: string, conf: number): string | null {
	if (SKIP.test(text)) return null;
	const m = /^([^\p{L}]*)([\p{L}]+(?:['’][\p{L}]+)*)([^\p{L}]*)$/u.exec(text);
	if (!m) return null;
	const [, pre, core, post] = m as unknown as [string, string, string, string];
	const lower = core.toLowerCase();
	if (known(lex, lower)) return null;
	const split = splitJoin(lex, lower);
	if (split) {
		const a = withCase(core, split[0]);
		// "Inthe" → "In the": the second part keeps lower case unless the word was all capitals
		const b = core === core.toUpperCase() && core.length > 1 ? split[1].toUpperCase() : split[1];
		return `${pre}${a} ${b}${post}`;
	}
	const c = closest(lex, lower, conf);
	return c ? `${pre}${withCase(core, c)}${post}` : null;
}

/** Correct an OCR result's words in place. Returns the corrections made. */
export function cleanOcrResult(lex: Lexicon, r: OcrResult, page: number): Correction[] {
	const out: Correction[] = [];
	for (const l of r.lines)
		for (const w of l.words) {
			const fixed = correctWord(lex, w.text, w.conf);
			if (fixed === null || fixed === w.text) continue;
			out.push({ page, before: w.text, after: fixed, conf: w.conf });
			setText(w, fixed);
		}
	return out;
}

/** A word's new text; its symbols no longer match, so they go (no raised runs are read from it). */
export function setText(w: OcrWord, text: string): void {
	w.text = text;
	delete w.symbols;
}
