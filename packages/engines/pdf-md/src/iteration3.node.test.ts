/**
 * Iteration 3: language-aware spacing (D17), picture-of-text detection and OCR (D15), slide subtitles (D14),
 * radicals and equation baselines. Public fixtures and synthetic data only (your own PDFs: local-corpus.node.test.ts).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { scoreMarkdown } from '../../../../scripts/lib/score.ts';
import { convertPdf, ocrSuggestion } from './convert.ts';
import type { PdfjsLib } from './extract.ts';
import { documentFrench, langVotes, paragraphFrench, voteOf } from './lang.ts';
import { collapseSpaces, tidySpacing } from './markdown.ts';
import { cropScaled, encodePgm, looksLikeText, ocrItems, raisedRuns, type OcrLine, type OcrResult } from './ocr.ts';
import { nodeOcr } from './ocr-node.ts';
import { isPictureOfText, textLikeness } from './picture-text.ts';
import { convertPages } from './pipeline.ts';
import { item, page } from './test-helpers.ts';
import { normalizeChars } from './text.ts';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const pub = `${root}fixtures/pdf/public/`;
const pdfjsDir = `${root}node_modules/pdfjs-dist/`;
const pdfjs = (await import(`${pdfjsDir}legacy/build/pdf.mjs`)) as unknown as PdfjsLib;
const assets = { cMapUrl: `${pdfjsDir}cmaps/`, standardFontDataUrl: `${pdfjsDir}standard_fonts/`, wasmUrl: `${pdfjsDir}wasm/` };
const run = (bytes: Uint8Array, o: Partial<Parameters<typeof convertPdf>[2]> = {}) => convertPdf(pdfjs, bytes.slice(), { target: 'md', assets, ...o });
const read = (name: string) => new Uint8Array(readFileSync(pub + name));
const expected = (name: string) => readFileSync(`${pub}${name}.expected.md`, 'utf8');
const md = (pages: Parameters<typeof convertPages>[0]) => convertPages(pages, { target: 'md', flavor: 'gfm', pageBreaks: 'none' }).text;

describe('language detection (D17)', () => {
	it('uses a declared language first', () => {
		expect(paragraphFrench('Is the method ready for the team today ?', 'fr-CA', false)).toBe(true);
		expect(paragraphFrench('Est-ce que la méthode est prête pour la réunion ?', 'en', true)).toBe(false);
		expect(documentFrench('fr', [])).toBe(true);
		expect(documentFrench('en-US', ['Est-ce que la salle est prête pour la visite ?'])).toBe(false);
	});
	it('votes on function words when nothing is declared, per paragraph over the document default', () => {
		expect(voteOf(langVotes('Est-ce que la salle est prête pour la visite ? Oui : nous avons tout vérifié'))).toBe('fr');
		expect(voteOf(langVotes('Is the schedule ready for the visit ? We think so : the rooms are booked'))).toBe('en');
		expect(paragraphFrench('« Est-ce que la salle est prête pour la visite ? Oui : nous avons tout vérifié ! »', undefined, false)).toBe(true);
		expect(paragraphFrench('Is the new method ready for the team ? The answer is simple : the tests are running !', undefined, true)).toBe(false);
		expect(documentFrench(undefined, ['Le budget est stable pour cette année et nous avons fini.', 'La salle est prête pour la visite.'])).toBe(true);
		expect(documentFrench(undefined, ['The budget is stable and the rooms are booked.'])).toBe(false);
	});
	it('short paragraphs follow the document default', () => {
		expect(paragraphFrench('Merci !', undefined, true)).toBe(true);
		expect(paragraphFrench('Merci !', undefined, false)).toBe(false);
		expect(paragraphFrench('Pourquoi pas ?', undefined, false)).toBe(false);
	});
	it('an accented loanword or place name never flips an English paragraph', () => {
		expect(paragraphFrench('Did the team find the café in Montréal that the host suggested ?', undefined, false)).toBe(false);
		expect(paragraphFrench('We met at the café near the Musée before the première ?', undefined, false)).toBe(false);
	});
});

describe('spacing tidy by language (D17)', () => {
	it('English: removes an ordinary space before ? : ; ! but never a no-break space', () => {
		expect(tidySpacing('What is Baking ? Three stages : one ; two !')).toBe('What is Baking? Three stages: one; two!');
		expect(tidySpacing('Ready\u00a0? Yes\u202f: done\u00a0!')).toBe('Ready\u00a0? Yes\u202f: done\u00a0!');
		expect(tidySpacing('a ratio of 3 : 1')).toBe('a ratio of 3 : 1');
	});
	it('French: keeps the space before ? : ; ! exactly, regular or no-break', () => {
		expect(tidySpacing('Pourquoi ? Parce que : voilà ; enfin !', true)).toBe('Pourquoi ? Parce que : voilà ; enfin !');
		expect(tidySpacing('Pourquoi\u00a0? Parce que\u202f: voilà\u202f; enfin\u00a0!', true)).toBe('Pourquoi\u00a0? Parce que\u202f: voilà\u202f; enfin\u00a0!');
		// brackets are tidied in every language
		expect(tidySpacing('la méthode ( nouvelle )', true)).toBe('la méthode (nouvelle)');
	});
	it('keeps a no-break space from the PDF through character clean-up and whitespace collapsing', () => {
		expect(normalizeChars('jour\u00a0? et\u2009fin')).toBe('jour\u00a0? et fin');
		expect(normalizeChars('«\u00a0x\u202f»')).toBe('«\u00a0x\u202f»');
		expect(normalizeChars('a\u00a0b')).toBe('a b');
		expect(collapseSpaces('  jour \u00a0 ?  fin ')).toBe('jour\u00a0? fin');
	});
	it('French document (declared fr): spaces kept, the English paragraph tidied (exact)', async () => {
		const r = await run(read('french-typography.pdf'));
		expect(r.text).toBe(expected('french-typography'));
	});
	it('English document without a declared language: the French paragraph keeps its spaces (exact)', async () => {
		const r = await run(read('english-with-french.pdf'));
		expect(r.text).toBe(expected('english-with-french'));
	});
});

describe('picture-of-text detection (D15)', () => {
	/** Synthetic greyscale images: text-like rows of short strokes, a bar chart, a noisy photo. */
	const W = 600;
	const H = 300;
	const canvas = () => new Uint8Array(W * H).fill(255);
	const textImage = () => {
		const g = canvas();
		for (let line = 0; line < 8; line++) {
			const y0 = 20 + line * 34;
			for (let x = 20; x < 560; x += 9) {
				if ((x / 9) % 7 === 6) continue; // word gaps
				for (let y = y0; y < y0 + 18; y++) for (let dx = 0; dx < 2; dx++) g[y * W + x + dx] = 20;
				for (let dx = 0; dx < 6; dx++) g[(y0 + 17) * W + x + dx] = 20;
			}
		}
		return g;
	};
	const chartImage = () => {
		const g = canvas();
		for (let b = 0; b < 6; b++) for (let y = 280 - (b + 2) * 30; y < 280; y++) for (let x = 40 + b * 90; x < 100 + b * 90; x++) g[y * W + x] = 60;
		for (let x = 30; x < 590; x++) g[280 * W + x] = 0;
		for (let y = 10; y < 281; y++) g[y * W + 30] = 0;
		return g;
	};
	const photoImage = () => {
		const g = canvas();
		let s = 7;
		for (let i = 0; i < g.length; i++) {
			s = (s * 1103515245 + 12345) & 0x7fffffff;
			g[i] = 80 + ((i % W) >> 2) + (s % 60);
		}
		return g;
	};
	it('flags text, never a chart or a photo', () => {
		expect(textLikeness(textImage(), W, H).verdict).toBe(true);
		expect(textLikeness(chartImage(), W, H).verdict).toBe(false);
		expect(textLikeness(photoImage(), W, H).verdict).toBe(false);
	});
	it('the thresholds reject a diagram whose labels are text but whose ink is mostly graphics', () => {
		expect(isPictureOfText({ ink: 0.04, mid: 0.01, lines: 8, textRows: 0.55, textInk: 0.72, ruleInk: 0.08, graphic: 0.33, density: 4.8, lineH: 33, colours: 325, verdict: false })).toBe(false);
		expect(isPictureOfText({ ink: 0.05, mid: 0.02, lines: 10, textRows: 0.48, textInk: 1, ruleInk: 0, graphic: 0.04, density: 4.7, lineH: 28, colours: 120, verdict: false })).toBe(true);
	});
	it('"ask" wording: slides for decks, pages for documents, singular and plural', () => {
		expect(ocrSuggestion([5, 6, 7, 10], true, 4)).toMatchObject({ id: 'pdf-ocr', message: '4 slides are pictures of text.', actionLabel: 'Read 4 slides with OCR', options: { ocr: 'always' } });
		expect(ocrSuggestion([3], true, 1)).toMatchObject({ message: '1 slide is a picture of text.', actionLabel: 'Read 1 slide with OCR' });
		expect(ocrSuggestion([1], false, 1)).toMatchObject({ message: '1 page is a picture of text.', actionLabel: 'Read 1 page with OCR' });
		expect(ocrSuggestion([1, 2], false, 2)).toMatchObject({ message: '2 pages are pictures of text.', actionLabel: 'Read 2 pages with OCR' });
	});
	it('"ask" on the slide deck: suggests the text slide only (not the chart), never loads OCR', async () => {
		const seen: unknown[] = [];
		let loaded = false;
		const r = await run(read('slide-screenshot.pdf'), { ocr: 'ask', onSuggest: (s) => seen.push(s), ocrEngine: async () => ((loaded = true), Promise.reject(new Error('no'))) });
		expect(seen).toMatchObject([{ message: '1 slide is a picture of text.', actionLabel: 'Read 1 slide with OCR', options: { ocr: 'always' }, pages: [2] }]);
		expect(loaded).toBe(false);
		expect(r.text).toContain('*[Figure: picture of text, not read]*');
		expect(r.text.match(/\*\[Figure\]\*/g)).toHaveLength(1); // the chart
	});
	it('"off": no detection, no suggestion', async () => {
		const seen: unknown[] = [];
		const r = await run(read('slide-screenshot.pdf'), { ocr: 'off', onSuggest: (s) => seen.push(s) });
		expect(seen).toEqual([]);
		expect(r.ocr).toBeUndefined();
	});
});

describe('OCR with tesseract.js in Node (D15)', () => {
	it('reads the picture-of-text slide into normal Markdown and leaves the chart alone (exact)', async () => {
		const r = await run(read('slide-screenshot.pdf'), { ocr: 'always', ocrEngine: nodeOcr });
		expect(r.text).toBe(expected('slide-screenshot'));
		expect(r.ocr?.read.map((x) => x.page)).toEqual([2]);
		expect(r.text).not.toMatch(/<br/);
	}, 60_000);
	it('reads a scanned page (exact)', async () => {
		const r = await run(read('scanned-page.pdf'), { ocr: 'always', ocrEngine: nodeOcr });
		expect(r.text).toBe(expected('scanned-page'));
		expect(scoreMarkdown(r.text, expected('scanned-page')).overall).toBe(1);
	}, 60_000);
	it('an OCR engine that cannot start leaves a warning and the placeholders, not a failure', async () => {
		const warnings: string[] = [];
		const r = await run(read('scanned-page.pdf'), { ocr: 'always', ocrEngine: () => Promise.reject(new Error('offline')), onWarn: (w) => warnings.push(w) });
		expect(warnings).toEqual(['OCR could not start, so pictures of text were not read (offline).']);
		// iteration 4.3 (D22): never the "Turn on OCR" note with OCR always; the picture says it was not read
		expect(r.text).toContain('*[Figure: picture of text, not read]*');
		expect(r.text).not.toContain('has no text');
	});
});

describe('OCR words → Markdown', () => {
	const line = (words: Array<[string, number, number, number, number]>, o: Partial<OcrLine> = {}): OcrLine => ({
		words: words.map(([text, x0, y0, x1, y1]) => ({ text, conf: 95, box: { x0, y0, x1, y1 } })),
		box: { x0: words[0]![1], y0: Math.min(...words.map((w) => w[2])), x1: words.at(-1)![3], y1: Math.max(...words.map((w) => w[4])) },
		baseline: { x0: 0, y0: o.baseline?.y0 ?? 40, x1: 1000, y1: o.baseline?.y1 ?? 40 },
		rowHeight: 24,
		descenders: 6,
		...o
	});
	it('bullets read as "e" / "+" become list items; lines become paragraphs, never <br> soup', () => {
		const r: OcrResult = {
			conf: 95,
			lines: [
				line([['Coupons', 10, 16, 130, 40], ['are', 140, 22, 180, 40], ['paid', 190, 16, 250, 46], ['yearly', 260, 16, 350, 46]], { baseline: { x0: 0, y0: 40, x1: 1000, y1: 40 } }),
				{ ...line([['e', 10, 82, 20, 92], ['First', 40, 72, 110, 96], ['point', 120, 72, 190, 102]]), baseline: { x0: 0, y0: 96, x1: 1000, y1: 96 } },
				{ ...line([['+', 10, 128, 20, 138], ['Second', 40, 118, 130, 142], ['point', 140, 118, 210, 148]]), baseline: { x0: 0, y0: 142, x1: 1000, y1: 142 } }
			]
		};
		const items = ocrItems(r, { box: { x0: 100, y0: 100, x1: 400, y1: 200 }, scale: 2 });
		const out = md([{ ...page(1, [item('Title', 72, 60, { size: 20 }), ...items]) }]);
		expect(out).toBe('# Title\n\nCoupons are paid yearly\n\n- First point\n- Second point\n');
	});
	it('a raised small run inside a word is an exponent', () => {
		const sym = (text: string, x0: number, y0: number, x1: number, y1: number) => ({ text, box: { x0, y0, x1, y1 } });
		const l: OcrLine = {
			words: [{ text: '1.045¹⁰', conf: 90, box: { x0: 0, y0: 10, x1: 110, y1: 40 }, symbols: [sym('1', 0, 18, 10, 40), sym('.', 12, 36, 15, 40), sym('0', 17, 18, 27, 40), sym('4', 29, 18, 39, 40), sym('5', 41, 18, 51, 40), sym('¹', 55, 10, 62, 26), sym('⁰', 64, 10, 72, 26)] }],
			box: { x0: 0, y0: 10, x1: 110, y1: 40 },
			baseline: { x0: 0, y0: 40, x1: 110, y1: 40 },
			rowHeight: 28,
			descenders: 6
		};
		l.words[0]!.text = '1.045¹⁰';
		expect(raisedRuns(l.words[0]!, l)).toEqual([[5, 7]]);
	});
	it('drops results that are not text: few words, low confidence or no real words', () => {
		const words = (ts: string[], conf = 92): OcrResult => ({ conf, lines: [{ words: ts.map((text, i) => ({ text, conf, box: { x0: i * 50, y0: 0, x1: i * 50 + 40, y1: 20 } })), box: { x0: 0, y0: 0, x1: 500, y1: 20 }, baseline: null, rowHeight: 20, descenders: 4 }] });
		expect(looksLikeText(words(['The', 'garden', 'grows', 'more', 'beans', 'than', 'its', 'owner', 'needs']))).toBe(true);
		expect(looksLikeText(words(['The', 'garden', 'grows', 'more', 'beans', 'than'], 40))).toBe(false);
		expect(looksLikeText(words(['~', '|', '/\\', '=:', '##', '<>', '%%', '_']))).toBe(false);
		expect(looksLikeText(words(['1965', '1970']))).toBe(false);
	});
	it('PGM and crops', () => {
		const pgm = encodePgm(new Uint8Array([0, 255, 128, 64]), 2, 2);
		expect(new TextDecoder().decode(pgm.slice(0, 11))).toBe('P5\n2 2\n255\n');
		expect(pgm.length).toBe(15);
		const c = cropScaled(new Uint8Array(100).fill(255), 10, 10, { x0: 4, y0: 4, x1: 6, y1: 6 }, 3, 2);
		expect([c.width, c.height]).toEqual([22, 22]);
	});
});

describe('slide subtitles (D14)', () => {
	const W = { width: 960, height: 540 };
	const deck = (slide2: ReturnType<typeof item>[]) => md([page(1, [item('Deck Title', 72, 200, { size: 40 })], W), page(2, slide2, W), page(3, [item('Third slide', 72, 60, { size: 30 }), item('Body text on the third slide.', 72, 120, { size: 18 })], W)]);
	it('a short line right under the title, second-largest on the slide, is ###', () => {
		const out = deck([item('Bond Prices', 72, 60, { size: 30 }), item('Five-year bond, 2019 to 2023', 72, 92, { size: 22 }), item('The price falls when market rates rise.', 72, 140, { size: 16 })]);
		expect(out).toContain('## Bond Prices\n\n### Five-year bond, 2019 to 2023\n\nThe price falls');
	});
	it('never body text: same size as the body, a lead-in ending in ":", or alone on the slide', () => {
		expect(deck([item('Bond Prices', 72, 60, { size: 30 }), item('Three stages of a loaf', 72, 92, { size: 16 }), item('The price falls when market rates rise.', 72, 120, { size: 16 })])).not.toContain('###');
		expect(deck([item('Bond Prices', 72, 60, { size: 30 }), item('Three stages of a loaf:', 72, 92, { size: 22 }), item('The price falls when market rates rise.', 72, 140, { size: 16 })])).not.toContain('###');
		expect(deck([item('Bond Prices', 72, 60, { size: 30 }), item('Only line on the slide', 72, 92, { size: 22 })])).not.toContain('###');
	});
});

describe('equations', () => {
	it('a radical with an index (vector √, vinculum rule) reads as ⁴√(…)', () => {
		const p = {
			...page(1, [item('g =', 72, 310, { size: 26 }), item('4', 144, 303.6, { size: 15, w: 8.5 }), item('(1.20)×(.85)', 164, 310, { size: 26, w: 150 }), item('− 1', 330, 310, { size: 26, w: 30 })]),
			rules: [{ x0: 162, y0: 284.5, x1: 316, y1: 285.5, dir: 'h' as const }]
		};
		expect(md([p])).toBe('g = <sup>4</sup>√((1.20)×(.85)) − 1\n');
	});
});
