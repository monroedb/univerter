/**
 * Iteration 4 (D18): table screenshots rebuilt from OCR word boxes, regions rendered as images when "Include
 * images" is on, OCR clean-up against the document's own words, and the per-feature switches (each one off gives
 * iteration 3's output). Public fixtures and synthetic data only.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { convertPdf, featuresOf } from './convert.ts';
import type { PdfjsLib } from './extract.ts';
import { buildLexicon, cleanOcrResult, correctWord, ocrDistance } from './ocr-clean.ts';
import { nodeOcr } from './ocr-node.ts';
import { buildGrid, looksLikeTable, prepareTable, underlines } from './ocr-table.ts';
import type { OcrFactory, OcrLine, OcrResult, OcrWord } from './ocr.ts';
import { tableVerdict, textLikeness } from './picture-text.ts';
import { nodeCanvas } from './render-node.ts';
import { item, page, synthPdf, unreadEquationOps, vectorChartOps } from './test-helpers.ts';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const pub = `${root}fixtures/pdf/public/`;
const pdfjsDir = `${root}node_modules/pdfjs-dist/`;
const pdfjs = (await import(`${pdfjsDir}legacy/build/pdf.mjs`)) as unknown as PdfjsLib;
const assets = { cMapUrl: `${pdfjsDir}cmaps/`, standardFontDataUrl: `${pdfjsDir}standard_fonts/`, wasmUrl: `${pdfjsDir}wasm/` };
const run = (bytes: Uint8Array, o: Partial<Parameters<typeof convertPdf>[2]> = {}) => convertPdf(pdfjs, bytes.slice(), { target: 'md', assets, ...o });
const read = (name: string) => new Uint8Array(readFileSync(pub + name));
const expected = (name: string) => readFileSync(`${pub}${name}.expected.md`, 'utf8');
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/* ---------- synthetic images ---------- */

const W = 600;
const H = 300;
/** A greyscale image with "text": short dark runs (letters) along rows. */
function blank(): Uint8Array {
	return new Uint8Array(W * H).fill(255);
}
function letters(g: Uint8Array, x0: number, x1: number, y0: number, h: number): void {
	for (let x = x0; x < x1; x += 7) for (let y = y0; y < y0 + h; y++) for (let k = 0; k < 3; k++) if (x + k < x1) g[y * W + x + k] = 20;
}
/** A ruled table: 5 rows × 3 columns of short "words", thin rules all round. */
function tableImage(): Uint8Array {
	const g = blank();
	for (let r = 0; r <= 5; r++) for (let x = 20; x < 580; x++) for (let t = 0; t < 2; t++) g[(30 + r * 50 + t) * W + x] = 30;
	for (const cx of [20, 200, 390, 578]) for (let y = 30; y < 282; y++) for (let t = 0; t < 2; t++) g[y * W + cx + t] = 30;
	for (let r = 0; r < 5; r++) for (const [a, b] of [[40, 150], [220, 330], [410, 520]]) letters(g, a!, b!, 48 + r * 50, 14);
	return g;
}
/** A bar chart: axes, thick bars, a few labels. */
function barChart(): Uint8Array {
	const g = blank();
	for (let y = 20; y < 270; y++) for (let t = 0; t < 2; t++) g[y * W + 40 + t] = 30;
	for (let x = 40; x < 580; x++) for (let t = 0; t < 2; t++) g[(270 + t) * W + x] = 30;
	for (let b = 0; b < 5; b++) for (let x = 70 + b * 100; x < 130 + b * 100; x++) for (let y = 270 - 40 * (b + 1); y < 270; y++) g[y * W + x] = 60;
	for (let b = 0; b < 5; b++) letters(g, 75 + b * 100, 125 + b * 100, 278, 12);
	return g;
}
/** A photo-like image: smooth gradients and noise (many mid tones). */
function photo(): Uint8Array {
	const g = blank();
	for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) g[y * W + x] = (x * 0.3 + y * 0.5 + ((x * 7919 + y * 104729) % 61)) & 0xff;
	return g;
}

/* ---------- synthetic OCR results ---------- */

function word(text: string, x0: number, y0: number, x1: number, y1: number, conf = 95): OcrWord {
	return { text, conf, box: { x0, y0, x1, y1 } };
}
function line(words: OcrWord[]): OcrLine {
	const box = { x0: Math.min(...words.map((w) => w.box.x0)), y0: Math.min(...words.map((w) => w.box.y0)), x1: Math.max(...words.map((w) => w.box.x1)), y1: Math.max(...words.map((w) => w.box.y1)) };
	return { words, box, baseline: null, rowHeight: box.y1 - box.y0, descenders: 0 };
}
const result = (lines: OcrLine[]): OcrResult => ({ lines, conf: 92 });
const noRules = { h: [], v: [] };
const gridText = (r: OcrResult, rules = noRules, h = 20) => buildGrid(r, rules, h)?.cells.map((row) => row.map((c) => c.map((x) => x.w.text).join(' ')));

describe('table screenshots: detection', () => {
	it('a ruled table of text is a table; a bar chart and a photo are not', () => {
		const t = textLikeness(tableImage(), W, H);
		expect(t.verdict).toBe(false); // not a plain picture of text (its rules hold much of the ink)
		expect(tableVerdict(t, W, H)).toBe(true);
		const c = textLikeness(barChart(), W, H);
		expect(c.verdict || tableVerdict(c, W, H)).toBe(false);
		const p = textLikeness(photo(), W, H);
		expect(p.verdict || tableVerdict(p, W, H)).toBe(false);
	});
	it('underlines under cell text are found (and erased before OCR); a filled block is not an underline', () => {
		const g = blank();
		for (let x = 100; x < 160; x++) for (let t = 0; t < 2; t++) g[(100 + t) * W + x] = 0; // underline, 60 px
		for (let x = 300; x < 400; x++) for (let y = 150; y < 190; y++) g[y * W + x] = 0; // a block
		letters(g, 100, 160, 80, 18);
		const u = underlines(g, W, H, 20);
		expect(u).toHaveLength(1);
		expect(u[0]).toMatchObject({ a0: 100, b0: 100, b1: 160 });
		const prep = prepareTable(g, W, H, { lineH: 30, hRules: [], vRules: [] });
		expect(prep.k).toBe(1);
		expect(prep.gray[101 * W + 130]).toBe(255);
		expect(prep.gray[170 * W + 350]).toBe(0);
	});
});

describe('table screenshots: grid from word boxes', () => {
	const rows = [
		['Bond', 'Coupon', 'Price'],
		['A', '4.5%', '$1,020'],
		['B', '3.0%', '$955'],
		['C', '5.25%', '$1,110']
	];
	const xs = [20, 200, 380];
	const res = () => result(rows.map((r, i) => line(r.map((t, c) => word(t, xs[c]!, 10 + i * 40, xs[c]! + t.length * 12, 30 + i * 40)))));
	it('rows by vertical overlap, columns from the gutters, first row as header', () => {
		expect(gridText(res())).toEqual(rows);
	});
	it('tesseract reading column by column does not matter (lines are ignored)', () => {
		const cols = [0, 1, 2].map((c) => line(rows.map((r, i) => word(r[c]!, xs[c]!, 10 + i * 40, xs[c]! + r[c]!.length * 12, 30 + i * 40))));
		expect(gridText(result(cols))).toEqual(rows);
	});
	it('a two-line header is one row; words of a cell on two lines join', () => {
		const r = result([
			line([word('Year', 20, 10, 70, 30), word('Actual', 200, 10, 270, 30), word('Average', 380, 10, 470, 30)]),
			line([word('Return', 200, 36, 280, 56), word('Return', 380, 36, 460, 56)]),
			line([word('1', 30, 100, 40, 120), word('.15', 210, 100, 250, 120), word('.105', 390, 100, 440, 120)]),
			line([word('2', 30, 160, 40, 180), word('.09', 210, 160, 250, 180), word('.105', 390, 160, 440, 180)]),
			line([word('3', 30, 220, 40, 240), word('.06', 210, 220, 250, 240), word('.105', 390, 220, 440, 240)])
		]);
		expect(gridText(r)).toEqual([
			['Year', 'Actual Return', 'Average Return'],
			['1', '.15', '.105'],
			['2', '.09', '.105'],
			['3', '.06', '.105']
		]);
	});
	it('a note under the table stays outside it; vertical rulings are column boundaries', () => {
		const r = res();
		r.lines.push(line([word('Prices', 20, 200, 90, 220), word('per', 100, 200, 140, 220), word('$1,000', 150, 200, 230, 220), word('of', 240, 200, 260, 220), word('face', 270, 200, 320, 220), word('value.', 330, 200, 400, 220)]));
		const g = buildGrid(r, noRules, 20)!;
		expect(g.cells).toHaveLength(4);
		expect(g.outside.lines.flatMap((l) => l.words.map((w) => w.text)).join(' ')).toBe('Prices per $1,000 of face value.');
		// with rulings at 150 and 330, "Coupon" / "Price" columns still split there
		expect(gridText(res(), { h: [], v: [{ x: 150, y0: 0, y1: 170 }, { x: 330, y0: 0, y1: 170 }] })).toEqual(rows);
	});
	it('ragged rows or a single column are not a grid (the caller writes plain OCR lines)', () => {
		const prose = result([0, 1, 2, 3].map((i) => line(['The', 'price', 'falls', 'when', 'rates', 'rise'].map((t, k) => word(t, 20 + k * 70 + (i % 2) * 33, 10 + i * 30, 20 + k * 70 + (i % 2) * 33 + 60, 30 + i * 30)))));
		expect(buildGrid(prose, noRules, 20)).toBeNull();
		const one = result([0, 1, 2, 3].map((i) => line([word(`item${i}`, 20, 10 + i * 30, 90, 30 + i * 30)])));
		expect(buildGrid(one, noRules, 20)).toBeNull();
	});
	it('numbers written ".105", "-.015", "$1,000" count as real words', () => {
		expect(looksLikeTable(result([line(['.105', '-.015', '$1,000', '(4%)', 'Totals'].map((t, i) => word(t, i * 80, 0, i * 80 + 60, 20)))]))).toBe(true);
		expect(looksLikeTable(result([line(['~', '|', 'ii', '¢'].map((t, i) => word(t, i * 80, 0, i * 80 + 60, 20, 30)))]))).toBe(false);
	});
});

describe('table screenshots: OCR modes (D15) and the switch', () => {
	it('"always" rebuilds the table screenshot as a Markdown table (exact)', async () => {
		const r = await run(read('table-screenshot.pdf'), { ocr: 'always', ocrEngine: nodeOcr, features: { tableOcr: true } });
		expect(r.text).toBe(expected('table-screenshot'));
		expect(r.ocr?.read[0]?.tables).toBe(1);
	}, 60_000);
	it('"ask" counts the table slide in "Read 1 slide with OCR"; "off" does nothing', async () => {
		let msg = '';
		const r = await run(read('table-screenshot.pdf'), { ocr: 'ask', ocrEngine: nodeOcr, features: { tableOcr: true }, onSuggest: (s) => (msg = s.actionLabel) });
		expect(msg).toBe('Read 1 slide with OCR');
		expect(r.text).toContain('*[Figure: picture of text, not read]*');
		const off = await run(read('table-screenshot.pdf'), { ocr: 'off' });
		expect(off.text).toContain('*[Figure]*');
	}, 60_000);
	it('tableOcr off: the table screenshot is not detected, as in iteration 3', async () => {
		let asked = false;
		const r = await run(read('table-screenshot.pdf'), { ocr: 'always', ocrEngine: nodeOcr, features: { tableOcr: false }, onSuggest: () => (asked = true) });
		expect(r.ocr?.detected).toEqual([]);
		expect(asked).toBe(false);
		expect(r.text).toContain('## Four bonds side by side\n\n*[Figure]*');
		// and the picture-of-text slide reads exactly as before
		expect((await run(read('slide-screenshot.pdf'), { ocr: 'always', ocrEngine: nodeOcr, features: { tableOcr: false } })).text).toBe(expected('slide-screenshot'));
	}, 60_000);
});

/* ---------- OCR clean-up ---------- */

const lexPages = [page(1, [item('The market rate and the return of a bond depend on the market and on the return of the bond.', 72, 100), item('Discount, discount, coupon and coupon payments.', 72, 120)])];
const lex = buildLexicon(lexPages, 'eng');

describe('OCR clean-up (lexicon from the real text)', () => {
	it('splits common joins when both parts are known', () => {
		expect(correctWord(lex, 'ofa', 95)).toBe('of a');
		expect(correctWord(lex, 'inthe', 95)).toBe('in the');
		expect(correctWord(lex, 'Inthe', 95)).toBe('In the');
		expect(correctWord(lex, 'ofthe,', 95)).toBe('of the,');
	});
	it('never splits real-looking words into two short words or a stray letter', () => {
		expect(correctWord(lex, 'mean', 96)).toBeNull(); // "me" + "an"
		expect(correctWord(lex, 'one', 96)).toBeNull(); // "on" + "e"
		expect(correctWord(lex, 'II', 92)).toBeNull();
	});
	it('corrects to the single lexicon word at edit distance 1, OCR confusions first', () => {
		expect(correctWord(lex, 'rnarket', 80)).toBe('market'); // rn → m
		expect(correctWord(lex, 'Retum', 80)).toBe('Return'); // m → rn
		expect(correctWord(lex, 'Dlscount', 70)).toBe('Discount'); // plain edit, low confidence, seen twice
		expect(correctWord(lex, 'RETUM', 80)).toBe('RETURN');
		expect(correctWord(lex, '(rnarket)', 80)).toBe('(market)');
	});
	it('leaves alone: known words, inflections, digits, symbols, URLs, high-confidence plain edits, ties', () => {
		expect(correctWord(lex, 'market', 50)).toBeNull();
		expect(correctWord(lex, 'returns', 50)).toBeNull();
		expect(correctWord(lex, 'markets', 50)).toBeNull();
		expect(correctWord(lex, 'it’s', 40)).toBeNull();
		expect(correctWord(lex, 'r2', 30)).toBeNull();
		expect(correctWord(lex, 'c0upon', 30)).toBeNull(); // a token with a digit is never touched
		expect(correctWord(lex, 'σ2', 30)).toBeNull();
		expect(correctWord(lex, 'x+y', 30)).toBeNull();
		expect(correctWord(lex, 'www.bond.com', 30)).toBeNull();
		expect(correctWord(lex, 'a@b.com', 30)).toBeNull();
		expect(correctWord(lex, 'Dlscount', 95)).toBeNull(); // a plain edit needs a low-confidence word
		expect(correctWord(lex, 'paymants', 50)).toBeNull(); // "payments" was seen once only
		// a word equally close to two lexicon words is ambiguous
		const tie = buildLexicon([page(1, [item('cart card cart card', 72, 100)])], 'eng');
		expect(correctWord(tie, 'carx', 40)).toBeNull();
		expect(correctWord(tie, 'carf', 40)).toBeNull();
	});
	it('only OCR text is corrected: the lexicon ignores OCR items, and the real text is never rewritten', () => {
		const withOcr = buildLexicon([page(1, [item('market', 72, 100), item('rnarket', 72, 120, { font: 'OCR' })])], 'eng');
		expect(withOcr.words.has('rnarket')).toBe(false);
		const r = result([line([word('the', 0, 0, 30, 20), word('rnarket', 40, 0, 120, 20, 80), word('ofa', 130, 0, 160, 20)])]);
		const fixes = cleanOcrResult(lex, r, 3);
		expect(fixes).toEqual([
			{ page: 3, before: 'rnarket', after: 'market', conf: 80 },
			{ page: 3, before: 'ofa', after: 'of a', conf: 95 }
		]);
		expect(r.lines[0]!.words.map((w) => w.text)).toEqual(['the', 'market', 'of a']);
	});
	it('weighted distance: confusions cost half an edit', () => {
		expect(ocrDistance('rnarket', 'market').cost).toBe(0.5);
		expect(ocrDistance('rnarket', 'market').plain).toBe(false);
		expect(ocrDistance('dlscount', 'discount')).toEqual({ cost: 0.5, plain: false });
		expect(ocrDistance('bonb', 'bond')).toEqual({ cost: 1, plain: true });
	});
	it('end to end on the slide screenshot: an OCR misread is fixed; with ocrCleanup off it stays', async () => {
		// the real OCR engine, with "market" misread as "rnarket" at confidence 70
		const misread: OcrFactory = async (lang) => {
			const e = await nodeOcr(lang);
			return {
				async recognize(img, mode) {
					const r = await e.recognize(img, mode);
					for (const l of r.lines) for (const w of l.words) if (w.text === 'market') Object.assign(w, { text: 'rnarket', conf: 70, symbols: undefined });
					return r;
				},
				terminate: () => e.terminate()
			};
		};
		const on = await run(read('slide-screenshot.pdf'), { ocr: 'always', ocrEngine: misread });
		expect(on.text).toBe(expected('slide-screenshot'));
		expect(on.ocr?.corrections).toEqual([{ page: 2, before: 'rnarket', after: 'market', conf: 70 }]);
		const off = await run(read('slide-screenshot.pdf'), { ocr: 'always', ocrEngine: misread, features: { ocrCleanup: false } });
		expect(off.text).toBe(expected('slide-screenshot').replace('Higher market rates', 'Higher rnarket rates'));
		expect(off.ocr?.corrections).toBeUndefined();
	}, 60_000);
});

/* ---------- rendered regions ("Include images") ---------- */

// a chart drawn with vectors and "+" glyphs (no raster image), and an equation the engine cannot read (two glyphs
// drawn over each other in the numerator and the denominator)
const chartPdf = () => synthPdf([{ ops: vectorChartOps() }]);
const eqPdf = () => synthPdf([{ ops: unreadEquationOps() }]);
const pngSize = (b: Uint8Array) => [new DataView(b.buffer, b.byteOffset).getUint32(16), new DataView(b.buffer, b.byteOffset).getUint32(20)];

describe('rendered regions (images on)', () => {
	it('a vector chart becomes images/figure-1.png (signature, size, reference)', async () => {
		const r = await run(chartPdf(), { images: true, canvas: nodeCanvas });
		expect(r.text).toBe('# Prices over time\n\n![Figure 1](images/figure-1.png)\n\nThe price falls when market rates rise.\n');
		expect(r.images.map((i) => i.path)).toEqual(['images/figure-1.png']);
		const png = r.images[0]!.bytes;
		expect([...png.slice(0, 8)]).toEqual(PNG);
		const [w, h] = pngSize(png);
		// the glyphs plus the axes they sit on, 2 pt around, at 3 px/pt
		expect(w).toBeGreaterThan(900);
		expect(Math.max(w!, h!)).toBeLessThanOrEqual(1600);
	});
	it('an equation the engine cannot read becomes images/equation-1.png', async () => {
		const r = await run(eqPdf(), { images: true, canvas: nodeCanvas });
		expect(r.text).toBe('y = ![Equation 1](images/equation-1.png)\n\nSome text here to make a body paragraph with words.\n');
		expect([...r.images[0]!.bytes.slice(0, 8)]).toEqual(PNG);
		expect(r.images[0]!.path).toBe('images/equation-1.png');
	});
	it('images off, no canvas, or renderRegions off: the placeholders are unchanged', async () => {
		for (const o of [{}, { images: true }, { images: true, canvas: nodeCanvas, features: { renderRegions: false } }]) {
			const c = await run(chartPdf(), o);
			expect(c.text).toBe('# Prices over time\n\n*[Figure]*\n\nThe price falls when market rates rise.\n');
			expect(c.images).toEqual([]);
			const e = await run(eqPdf(), o);
			expect(e.text).toBe('y = *[Equation]*\n\nSome text here to make a body paragraph with words.\n');
		}
	});
	it('plain text keeps [Figure] / [Equation] even with images on', async () => {
		const e = await run(eqPdf(), { target: 'txt', images: true, canvas: nodeCanvas });
		expect(e.text).toContain('y = [Equation]');
		expect(e.images).toEqual([]);
	});
});

describe('feature switches', () => {
	it('all on by default (iteration 4.1); each can be switched off', () => {
		const on = { tableOcr: true, renderRegions: true, ocrCleanup: true, blockOrder: true, creditLines: true, textlessPages: true, wrappedTables: true };
		expect(featuresOf()).toEqual(on);
		expect(featuresOf({ ocrCleanup: false })).toEqual({ ...on, ocrCleanup: false });
		expect(featuresOf({ tableOcr: false })).toEqual({ ...on, tableOcr: false });
	});
});
