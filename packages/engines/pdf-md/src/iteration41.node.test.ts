/**
 * Iteration 4.1: the two D18 rules for OCR (OCR only fills pictures and never changes real text; a table picture becomes
 * a table only when its grid is clean), side-by-side block order, and image credit lines. Public fixtures and synthetic
 * data only (your own PDFs: local-corpus.node.test.ts).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { convertPdf } from './convert.ts';
import type { PdfjsLib } from './extract.ts';
import { nodeOcr } from './ocr-node.ts';
import { buildGrid } from './ocr-table.ts';
import type { OcrLine, OcrResult, OcrWord } from './ocr.ts';
import { isPlaceholderLine, realTextKept, synthPdf, tj } from './test-helpers.ts';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const pub = `${root}fixtures/pdf/public/`;
const pdfjsDir = `${root}node_modules/pdfjs-dist/`;
const pdfjs = (await import(`${pdfjsDir}legacy/build/pdf.mjs`)) as unknown as PdfjsLib;
const assets = { cMapUrl: `${pdfjsDir}cmaps/`, standardFontDataUrl: `${pdfjsDir}standard_fonts/`, wasmUrl: `${pdfjsDir}wasm/` };
const run = (bytes: Uint8Array, o: Partial<Parameters<typeof convertPdf>[2]> = {}) => convertPdf(pdfjs, bytes.slice(), { target: 'md', assets, ...o });
const read = (name: string) => new Uint8Array(readFileSync(pub + name));
const expected = (name: string) => readFileSync(`${pub}${name}.expected.md`, 'utf8');

describe('rule 1: OCR only fills pictures (the invariant helper)', () => {
	it('placeholders are the only lines OCR may replace', () => {
		expect(isPlaceholderLine('*[Figure]*')).toBe(true);
		expect(isPlaceholderLine('*[Figure: picture of text, not read]*')).toBe(true);
		expect(isPlaceholderLine('*[Equation]*')).toBe(true);
		expect(isPlaceholderLine('*[Page 3 has no text. Turn on OCR to read it.]*')).toBe(true);
		expect(isPlaceholderLine('## Figure')).toBe(false);
	});
	it('fails when a real heading or line changes, goes missing or moves', () => {
		const off = '## Tax brackets for 2023\n\n*[Figure]*\n\nSource: CRA';
		expect(realTextKept(off, '## Tax brackets for 2023\n\n| a | b |\n\nSource: CRA')).toBeNull();
		expect(realTextKept(off, '## 2023\n\n**Tax brackets for**\n\n| a | b |\n\nSource: CRA')).toBe('## Tax brackets for 2023');
		expect(realTextKept(off, 'Source: CRA\n\n## Tax brackets for 2023')).toBe('Source: CRA');
	});
});

describe('rule 1 on every public fixture: OCR off vs OCR always (table OCR on)', () => {
	const names = readdirSync(pub).filter((f) => f.endsWith('.pdf'));
	for (const name of names)
		it(name, async () => {
			const off = (await run(read(name))).text;
			const on = (await run(read(name), { ocr: 'always', ocrEngine: nodeOcr })).text;
			expect(realTextKept(off, on)).toBeNull();
		}, 60_000);
});

describe('rule 1 on synthetic overlaps', () => {
	it('a title box overlapping the top of a table picture, and a label on top of a picture of text (exact)', async () => {
		const off = (await run(read('ocr-overlap.pdf'))).text;
		const r = await run(read('ocr-overlap.pdf'), { ocr: 'always', ocrEngine: nodeOcr });
		expect(r.text).toBe(expected('ocr-overlap'));
		expect(realTextKept(off, r.text)).toBeNull();
		expect(r.text).toContain('## Four bonds side by side this week\n');
		expect(r.ocr?.read.map((x) => x.tables ?? 0).sort()).toEqual([0, 1]);
	}, 60_000);
});

describe('rule 2: a table picture without a clean grid stays a picture', () => {
	it('a dense table picture with wrapped cells: byte-identical to table OCR off, not counted by "ask"', async () => {
		const off = (await run(read('table-dense.pdf'), { ocr: 'always', ocrEngine: nodeOcr, features: { tableOcr: false } })).text;
		const on = await run(read('table-dense.pdf'), { ocr: 'always', ocrEngine: nodeOcr });
		expect(on.text).toBe(off);
		expect(on.text).toBe(expected('table-dense'));
		expect(on.ocr?.detected).toEqual([]);
		let asked = false;
		await run(read('table-dense.pdf'), { ocr: 'ask', ocrEngine: nodeOcr, onSuggest: () => (asked = true) });
		expect(asked).toBe(false);
	}, 60_000);

	const word = (text: string, x0: number, y0: number, x1: number, y1: number, conf = 95): OcrWord => ({ text, conf, box: { x0, y0, x1, y1 } });
	const line = (words: OcrWord[]): OcrLine => {
		const box = { x0: Math.min(...words.map((w) => w.box.x0)), y0: Math.min(...words.map((w) => w.box.y0)), x1: Math.max(...words.map((w) => w.box.x1)), y1: Math.max(...words.map((w) => w.box.y1)) };
		return { words, box, baseline: null, rowHeight: box.y1 - box.y0, descenders: 0 };
	};
	const res = (lines: OcrLine[]): OcrResult => ({ lines, conf: 92 });
	const cellLine = (y: number, cells: Array<[number, string]>) => line(cells.flatMap(([x, t]) => t.split(' ').map((w, i) => word(w, x + i * 70, y, x + i * 70 + 60, y + 20))));
	const header = cellLine(10, [[20, 'Option'], [200, 'Meaning'], [500, 'Risk']]);
	const why = (r: OcrResult, rules = { h: [] as Array<{ y: number; x0: number; x1: number }>, v: [] }) => {
		let reason = '';
		const g = buildGrid(r, rules, 20, (w) => (reason = w));
		return g ? 'clean' : reason;
	};
	it('wrapped prose cells (continuation lines) are not a clean grid', () => {
		const r = res([header, cellLine(50, [[20, 'Lease'], [200, 'pays a fixed'], [500, 'payments go']]), cellLine(74, [[200, 'amount every month'], [500, 'on when idle']]), cellLine(110, [[20, 'Loan'], [200, 'borrows from'], [500, 'rates may']]), cellLine(134, [[200, 'a bank and repays'], [500, 'rise before']])]);
		expect(why(r)).not.toBe('clean');
	});
	it('the same wrapped cells are a clean grid when rulings separate every row', () => {
		const r = res([header, cellLine(50, [[20, 'Lease'], [200, 'pays a fixed'], [500, 'payments go']]), cellLine(74, [[200, 'amount every month'], [500, 'on when idle']]), cellLine(110, [[20, 'Loan'], [200, 'borrows from'], [500, 'rates may']]), cellLine(134, [[200, 'a bank and repays'], [500, 'rise before']]), cellLine(170, [[20, 'Cash'], [200, 'pays today'], [500, 'less cash']])]);
		const rules = { h: [40, 100, 160, 200].map((y) => ({ y, x0: 0, x1: 800 })), v: [] };
		expect(why(r, rules)).toBe('clean');
	});
	it('a continuation row with prose in an empty first column, uneven rows, or fewer than 3 rows are rejected', () => {
		const prose = res([header, cellLine(50, [[20, 'Lease'], [200, 'pays'], [500, 'idle']]), cellLine(90, [[200, 'and then it goes on'], [500, 'x']]), cellLine(130, [[20, 'Cash'], [200, 'today'], [500, 'less']])]);
		expect(why(prose)).not.toBe('clean');
		const uneven = res([header, cellLine(50, [[20, 'A'], [200, '1'], [500, '2']]), cellLine(80, [[20, 'B'], [200, '3'], [500, '4']]), cellLine(200, [[20, 'C'], [200, '5'], [500, '6']]), cellLine(230, [[20, 'D'], [200, '7'], [500, '8']])]);
		expect(why(uneven)).toBe('uneven row pitch');
		expect(why(res([header, cellLine(50, [[20, 'A'], [200, '1'], [500, '2']])]))).toBe('fewer than 3 rows');
	});
	it('a short value under an empty first cell (a totals line) is fine', () => {
		const r = res([header, cellLine(50, [[20, 'A'], [200, '1'], [500, '2']]), cellLine(90, [[20, 'B'], [200, '3'], [500, '4']]), cellLine(130, [[200, '4'], [500, '6']])]);
		expect(why(r)).toBe('clean');
	});
});

describe('block order: side-by-side boxes and diagram labels (blockOrder)', () => {
	for (const name of ['side-by-side', 'side-by-side-untagged'])
		it(`${name}: box by box, label by label, the real table stays a table (exact)`, async () => {
			expect((await run(read(`${name}.pdf`))).text).toBe(expected(name));
		});
	it('blockOrder off: the old reading (a fake table, labels read across)', async () => {
		const t = (await run(read('side-by-side.pdf'), { features: { blockOrder: false } })).text;
		expect(t).toContain('| **Leasing** | **Buying** |');
		expect(t).toContain('Shared Brand Hard to');
		expect(t).toContain('| **Region** | **Rate** |');
	});
});

describe('image credit lines (creditLines)', () => {
	const ON = `# Field Trip Photos

Week 7 review

## The plant at night

![Figure 1](images/figure-1.png)

Image: [https://example.com/about](https://example.com/about)

## Three views of the site

![Figure 2](images/figure-2.png)

Images: [https://photos.example.org/site/north-gate](https://photos.example.org/site/north-gate),

[https://photos.example.org/site/loading-dock](https://photos.example.org/site/loading-dock),

[https://photos.example.org/site/roof](https://photos.example.org/site/roof)

## The control room

![Figure 3](images/figure-3.png)

Photo credit: [Jane Doe](https://example.com/jane)

## La salle des machines

![Figure 4](images/figure-4.png)

Crédit photo: [https://exemple.fr/photo](https://exemple.fr/photo)

## Where the numbers come from

Source: Statistics Canada, 2023

Source: Bank of Canada ([https://www.bankofcanada.ca](https://www.bankofcanada.ca/))

Image of the plant: [https://example.com/plant](https://example.com/plant)

[https://www.youtube.com/watch?v=abc123](https://www.youtube.com/watch?v=abc123)

## Next steps

Visit the plant again in the spring.

Image: [https://example.com/spring](https://example.com/spring)
`;
	it('images off: credit lines are left out; citations, labelled text and video links stay (exact)', async () => {
		expect((await run(read('credit-lines.pdf'))).text).toBe(expected('credit-lines'));
	});
	it('images on: each credit follows its picture; a credit on a slide with no picture stays (exact)', async () => {
		const r = await run(read('credit-lines.pdf'), { images: true });
		expect(r.text).toBe(ON);
		expect(r.images).toHaveLength(4);
	});
	it('plain text leaves credits out', async () => {
		const t = (await run(read('credit-lines.pdf'), { target: 'txt' })).text;
		expect(t).not.toContain('example.com/about');
		expect(t).toContain('Source: Statistics Canada, 2023');
	});
	it('creditLines off: credit lines are ordinary text, in place', async () => {
		const t = (await run(read('credit-lines.pdf'), { features: { creditLines: false } })).text;
		expect(t).toContain('## The plant at night\n\n*[Figure]*\n\nImage: [https://example.com/about](https://example.com/about)');
		expect(t).toContain('Image: [https://example.com/spring]');
	});
	it('a credit above its picture moves right after it (images on)', async () => {
		const ops =
			tj('F1', 9, 72, 740, 'Photo: https://example.com/a, https://example.com/b') + tj('F1', 12, 72, 700, 'A paragraph between the credit and the picture.') + 'q 300 0 0 200 72 450 cm /Im1 Do Q\n' + tj('F1', 12, 72, 420, 'Text under the picture.');
		const r = await run(synthPdf([{ ops }]), { images: true });
		expect(r.text).toBe('A paragraph between the credit and the picture.\n\n![Figure 1](images/figure-1.png)\n\nPhoto: https://example.com/a, https://example.com/b\n\nText under the picture.\n');
		const off = await run(synthPdf([{ ops }]));
		expect(off.text).toBe('A paragraph between the credit and the picture.\n\n*[Figure]*\n\nText under the picture.\n');
	});
});

describe('iteration 4.2: comparison slides in many layouts (blockOrder)', () => {
	for (const name of ['comparison-slides', 'comparison-slides-untagged'])
		it(`${name}: every box top to bottom, columns left to right (exact)`, async () => {
			expect((await run(read(`${name}.pdf`))).text).toBe(expected(name));
		});
	for (const name of ['table-shapes', 'table-shapes-untagged'])
		it(`${name}: real tables, numbers, key/value rows and a wrapped cell read as before (exact, same with blockOrder off)`, async () => {
			const on = (await run(read(`${name}.pdf`))).text;
			expect(on).toBe(expected(name));
			expect((await run(read(`${name}.pdf`), { features: { blockOrder: false } })).text).toBe(on);
			expect(on).toContain('| **Region** | **Rate** | **Change** |');
			expect(on).toContain('| Late-season heirloom tomatoes grown in raised beds | 8.416% |');
		});
	it('blockOrder off: the comparison slides fall back to the old reading', async () => {
		const t = (await run(read('comparison-slides.pdf'), { features: { blockOrder: false } })).text;
		expect(t).not.toBe(expected('comparison-slides'));
		expect(t).toContain('| **Benefits** | **Risks** |');
	});
	it('two columns of short words (no sentence flow) are never split into boxes', async () => {
		const rows = [['Country', 'Capital'], ['Canada', 'Ottawa'], ['France', 'Paris'], ['Japan', 'Tokyo'], ['Brazil', 'Brasilia']];
		const ops = tj('F2', 20, 72, 700, 'Capitals') + rows.map(([a, b], i) => tj('F1', 16, 72, 640 - i * 22, a!) + tj('F1', 16, 260, 640 - i * 22, b!)).join('');
		const t = (await run(synthPdf([{ ops }]))).text;
		expect(t).toBe((await run(synthPdf([{ ops }]), { features: { blockOrder: false } })).text);
		expect(t).not.toMatch(/Canada\n\nFrance/);
	});
	it('two paragraphs side by side whose gap is narrower than the line joiner, untagged, are split at the channel', async () => {
		const left = ['Firms that grow by buying', 'rivals often pay too much', 'for the shares they buy.'];
		const right = ['Firms that grow on their', 'own take longer but keep', 'their culture intact.'];
		const ops = left.map((t, i) => tj('F1', 16, 72, 640 - i * 20, t)).join('') + right.map((t, i) => tj('F1', 16, 290, 640 - i * 20, t)).join('');
		const t = (await run(synthPdf([{ ops }]))).text;
		expect(t).toBe('Firms that grow by buying rivals often pay too much for the shares they buy.\n\nFirms that grow on their own take longer but keep their culture intact.\n');
	});
});
