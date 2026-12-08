/**
 * Iteration 2 regressions on synthetic PDFs (real pdf.js, Node legacy build): LibreOffice-style superscripts,
 * inline emphasis / links, tables, equations, "Include images" and GFM footnotes. Every PDF is generated here, so
 * the item segmentation is exactly the case being tested.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { analyzeDefects } from '../../../../scripts/lib/defects.ts';
import { convertPdf } from './convert.ts';
import type { PdfjsLib } from './extract.ts';
import { rect, synthPdf, tj } from './test-helpers.ts';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const pdfjsDir = `${root}node_modules/pdfjs-dist/`;
const pdfjs = (await import(`${pdfjsDir}legacy/build/pdf.mjs`)) as unknown as PdfjsLib;
const assets = { cMapUrl: `${pdfjsDir}cmaps/`, standardFontDataUrl: `${pdfjsDir}standard_fonts/`, wasmUrl: `${pdfjsDir}wasm/` };
// pdf.js takes ownership of the buffer: hand it a copy each time
const run = (bytes: Uint8Array, o: Partial<Parameters<typeof convertPdf>[2]> = {}) => convertPdf(pdfjs, bytes.slice(), { target: 'md', assets, ...o });
const BULLET = '\x95'; // WinAnsi bullet

describe('superscripts (LibreOffice segmentation)', () => {
	it('keeps exponents after a bullet drawn on its own baseline', async () => {
		// a deck-style variance line: bullet 4.4 pt above the text baseline, then "σ", a raised "2" followed by a space
		// run on the raised baseline, and the formula restarting on the main baseline (three times)
		const y = 500;
		const ops =
			tj('F1', 30, 108, y + 4.4, BULLET) +
			tj('F5', 30, 122.4, y, 's') +
			tj('F1', 17.4, 140.5, y + 8.9, '2') +
			tj('F1', 17.4, 150.2, y + 8.9, ' ') +
			tj('F1', 30, 158.5, y, '= .4(.12-.108)') +
			tj('F1', 17.4, 340.1, y + 8.9, '2') +
			tj('F1', 17.4, 349.7, y + 8.9, ' ') +
			tj('F1', 30, 358.1, y, '+ .6(.1-.108)') +
			tj('F1', 17.4, 523, y + 8.9, '2') +
			tj('F1', 30, 541, y, '= .000096');
		const out = (await run(synthPdf([{ ops, width: 960, height: 540 }]))).text;
		expect(out).toContain('σ<sup>2</sup> = .4(.12-.108)<sup>2</sup> + .6(.1-.108)<sup>2</sup> = .000096');
		expect(out).not.toMatch(/σ2|\)2 /);
	});
});

describe('inline styles and links', () => {
	it('writes bold, italic, underline, inline code and links, merged across runs', async () => {
		const y = 700;
		const ops =
			tj('F1', 12, 72, y, 'Plain ') +
			tj('F2', 12, 106, y, 'bold words') +
			tj('F2', 12, 168, y, ' together') +
			tj('F1', 12, 222, y, ' then ') +
			tj('F3', 12, 256, y, 'italic') +
			tj('F1', 12, 292, y, ' and ') +
			tj('F1', 12, 320, y, 'underlined') +
			rect(320, y - 2.2, 56, 0.8) +
			tj('F1', 12, 380, y, ' with ') +
			tj('F4', 12, 412, y, 'npm test') +
			tj('F1', 12, 72, y - 30, 'See the ') +
			tj('F1', 12, 118, y - 30, 'course site') +
			tj('F1', 12, 180, y - 30, ' for details.');
		const out = (await run(synthPdf([{ ops, links: [{ rect: [117, y - 33, 179, y - 20], uri: 'https://example.org/course' }] }]))).text;
		expect(out).toContain('Plain **bold words together** then _italic_ and <u>underlined</u> with `npm test`');
		expect(out).toContain('See the [course site](https://example.org/course) for details.');
	});
	it('never wraps a whole heading in emphasis', async () => {
		const ops = tj('F2', 24, 72, 720, 'A Bold Title') + tj('F1', 11, 72, 690, 'Body text that is long enough to set the body size of this page.');
		const out = (await run(synthPdf([{ ops }]))).text;
		expect(out).toMatch(/^# A Bold Title$/m);
	});
});

describe('tables', () => {
	it('reads tab-separated columns as a GFM table, and as a clean list in CommonMark', async () => {
		const rows = [
			['Weather', 'Probability', 'A', 'B'],
			['Sunny', '0.4', '0.18', '0.35'],
			['Cloudy', '0.4', '0.12', '0.22'],
			['Rainy', '0.2', '0.03', '0.05']
		];
		let ops = tj('F6', 20, 86, 470, 'Suppose a gardener has estimated the following yields for two beds:');
		rows.forEach((r, i) => {
			const y = 430 - i * 24;
			// one item per cell, separated by wide space runs (LibreOffice tab stops)
			[122, 266, 482, 626].forEach((x, k) => {
				ops += tj('F6', 20, x, y, r[k]!);
				if (k < 3) ops += tj('F6', 20, x + 60, y, '          ');
			});
		});
		const pdf = synthPdf([{ ops, width: 960, height: 540 }]);
		const gfm = (await run(pdf)).text;
		expect(gfm).toContain('| Weather | Probability | A | B |\n| --- | --- | --- | --- |\n| Sunny | 0.4 | 0.18 | 0.35 |\n| Cloudy | 0.4 | 0.12 | 0.22 |\n| Rainy | 0.2 | 0.03 | 0.05 |');
		const cm = (await run(pdf, { flavor: 'commonmark' })).text;
		expect(cm).toContain('- Sunny; Probability: 0.4; A: 0.18; B: 0.35');
		expect(cm).not.toContain('|');
	});
	it('builds a ruled grid from cell rules, joins wrapped cell lines and never splits a word', async () => {
		let ops = '';
		const xs = [72, 252, 432];
		const ys = [700, 670, 620, 590];
		for (const y of ys) ops += rect(72, y, 360, 0.6);
		for (const x of xs) ops += rect(x, 590, 0.6, 110);
		ops += tj('F2', 11, 78, 682, 'Garden bed') + tj('F2', 11, 258, 682, 'Frost loss');
		ops += tj('F1', 11, 78, 652, 'Early spring lettuce and kale') + tj('F1', 11, 78, 638, 'beds') + tj('F1', 11, 258, 652, '2.815%');
		ops += tj('F1', 11, 78, 602, 'Raised herb beds') + tj('F1', 11, 258, 602, '8.416%');
		const out = (await run(synthPdf([{ ops }]))).text;
		expect(out).toContain('| **Garden bed** | **Frost loss** |\n| --- | --- |\n| Early spring lettuce and kale beds | 2.815% |\n| Raised herb beds | 8.416% |');
		expect(analyzeDefects(out).splitWordCells).toBe(0);
	});
});

describe('equations', () => {
	it('rebuilds a built-up fraction as linear text on its line', async () => {
		// PV = C1 / (r − g): numerator and denominator in their own runs around a thin bar
		const ops =
			tj('F3', 24, 100, 400, 'PV') + tj('F1', 24, 140, 400, '=') + tj('F3', 24, 172, 414, 'C') + tj('F1', 14, 189, 410, '1') + rect(166, 406, 40, 1) + tj('F3', 24, 168, 382, 'r - g') + tj('F1', 11, 72, 300, 'where C is the first cash flow, r the discount rate and g the growth rate of the cash flows.');
		const out = (await run(synthPdf([{ ops }]))).text;
		expect(out).toMatch(/_PV_ = C<sub>1<\/sub> \/ \(r - g\)/);
		expect(analyzeDefects(out).bareNumberLines).toBe(0);
	});
	it('rebuilds a sum with limits and stacked fraction pieces, never as scrambled tokens', async () => {
		const ops =
			tj('F1', 20, 60, 400, 'NPV =') +
			tj('F5', 30, 125, 394, 'S') + // Σ in Symbol
			tj('F1', 11, 131, 422, 'T') +
			tj('F1', 11, 127, 380, 't=0') +
			tj('F1', 20, 172, 412, 'CF') + tj('F1', 11, 198, 408, 't') + rect(160, 404, 56, 1) + tj('F1', 20, 160, 384, '(1+k)') + tj('F1', 11, 208, 392, 't');
		const out = (await run(synthPdf([{ ops }]))).text;
		expect(out).toMatch(/NPV = [Σ∑]<sub>t=0<\/sub><sup>T<\/sup> CF<sub>t<\/sub> \/ \(1\+k\)<sup>t<\/sup>/);
		expect(out.split('\n').filter((l) => /^\s*\d+\s*$/.test(l))).toEqual([]);
	});
});

describe('overlapping runs', () => {
	it('interleaves a run that pdf.js merged across a gap where another font draws a bracket', async () => {
		// "AssetValue" and "aka NPV" in one italic TJ with a wide kern; "(" and ")=" in the upright font inside / after it
		const ops =
			'BT /F3 20 Tf 1 0 0 1 100 400 Tm [(AssetValue) -900 (aka NPV)] TJ ET\n' +
			tj('F1', 20, 207.5, 400, '(') +
			tj('F1', 20, 313, 400, ')=') +
			tj('F1', 11, 72, 300, 'Body text that sets the body size of this page, long enough to count as prose.');
		const out = (await run(synthPdf([{ ops }]))).text;
		expect(out).toMatch(/_AssetValue_ ?\( ?_aka NPV_\)=/);
	});
});

describe('include images', () => {
	const ops = tj('F1', 12, 72, 720, 'A chart of results:') + 'q 200 0 0 150 72 520 cm /Im1 Do Q\n' + tj('F1', 12, 72, 490, 'Text after the chart.');
	it('writes images/figure-N.png and references it', async () => {
		const r = await run(synthPdf([{ ops }]), { images: true });
		expect(r.text).toContain('![Figure 1](images/figure-1.png)');
		expect(r.images.map((f) => f.path)).toEqual(['images/figure-1.png']);
		const png = r.images[0]!.bytes;
		expect([...png.slice(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
		// width × height in IHDR: the 200 × 150 pt figure at the image's own resolution or better
		const dv = new DataView(png.buffer, png.byteOffset);
		expect(dv.getUint32(16)).toBeGreaterThanOrEqual(200);
		expect(dv.getUint32(20)).toBeGreaterThanOrEqual(150);
	});
	it('keeps the placeholder when the option is off', async () => {
		const r = await run(synthPdf([{ ops }]));
		expect(r.text).toContain('*[Figure]*');
		expect(r.images).toEqual([]);
	});
});

describe('footnotes', () => {
	const pub = `${root}fixtures/pdf/public/`;
	it('writes GFM footnotes for the footnotes fixture exactly', async () => {
		const r = await run(new Uint8Array(readFileSync(`${pub}footnotes.pdf`)));
		expect(r.text).toBe(readFileSync(`${pub}footnotes.expected.md`, 'utf8'));
	});
	it('keeps superscript marks and notes in place for CommonMark', async () => {
		const r = await run(new Uint8Array(readFileSync(`${pub}footnotes.pdf`)), { flavor: 'commonmark' });
		expect(r.text).toContain('definitions.<sup>1</sup>');
		expect(r.text).toContain('<sup>1</sup> A definition should be written down');
		expect(r.text).not.toContain('[^1]');
	});
});
