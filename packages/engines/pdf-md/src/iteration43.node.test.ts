/**
 * Iteration 4.3 (D22, D20 extension): pages with no text layer handled per picture (`textlessPages`), document tables
 * whose cells wrap over several lines (`wrappedTables`), and PowerPoint's automatic image attribution as a credit line.
 * Made-up public fixtures and synthetic data only.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { convertPdf, type OcrSuggestion } from './convert.ts';
import type { PdfjsLib } from './extract.ts';
import { nodeOcr } from './ocr-node.ts';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const pub = `${root}fixtures/pdf/public/`;
const pdfjsDir = `${root}node_modules/pdfjs-dist/`;
const pdfjs = (await import(`${pdfjsDir}legacy/build/pdf.mjs`)) as unknown as PdfjsLib;
const assets = { cMapUrl: `${pdfjsDir}cmaps/`, standardFontDataUrl: `${pdfjsDir}standard_fonts/`, wasmUrl: `${pdfjsDir}wasm/` };
const run = (bytes: Uint8Array, o: Partial<Parameters<typeof convertPdf>[2]> = {}) => convertPdf(pdfjs, bytes.slice(), { target: 'md', assets, ...o });
const read = (name: string) => new Uint8Array(readFileSync(pub + name));
const file = (name: string) => readFileSync(pub + name, 'utf8');
const NOTE = /has no text\. Turn on OCR to read it\./;

describe('pages with no text layer (textlessPages)', () => {
	for (const name of ['textless-slides', 'textless-document']) {
		it(`${name}: OCR off: the note only for pictures of text; a photo is a figure; a blank page and the logo are nothing (exact)`, async () => {
			expect((await run(read(`${name}.pdf`))).text).toBe(file(`${name}.off.md`));
		});
		it(`${name}: OCR ask: the same note, and the pictures of text are counted in "Read N … with OCR"`, async () => {
			let s: OcrSuggestion | null = null;
			const r = await run(read(`${name}.pdf`), { ocr: 'ask', ocrEngine: nodeOcr, onSuggest: (x) => (s = x) });
			expect(r.text).toBe(file(`${name}.off.md`));
			expect(s).toMatchObject(name === 'textless-slides' ? { actionLabel: 'Read 2 slides with OCR', pages: [2, 5] } : { actionLabel: 'Read 1 page with OCR', pages: [2] });
		}, 60_000);
		it(`${name}: OCR always: read like a normal slide / page (title, bullets, tables), never the note (exact)`, async () => {
			const r = await run(read(`${name}.pdf`), { ocr: 'always', ocrEngine: nodeOcr });
			expect(r.text).toBe(file(`${name}.expected.md`));
			expect(r.text).not.toMatch(NOTE);
		}, 60_000);
	}
	it('the pasted slides read as slides: "##" titles, list items, rebuilt tables', () => {
		const t = file('textless-slides.expected.md');
		expect(t).toContain('## Quarterly results\n\n- Revenue grew in every region');
		expect(t).toContain('| Region | Q1 | Q2 |');
		expect(t).toContain('## Staffing plan');
		expect(t).toContain('| Team | Now | Target | Change |');
	});
	it('textlessPages off: every page without a text layer gets the note, as before', async () => {
		const t = (await run(read('textless-slides.pdf'), { features: { textlessPages: false } })).text;
		expect(t.match(/has no text/g)).toHaveLength(4);
	});
	it('the note never appears with OCR always, on any public fixture', async () => {
		for (const f of readdirSync(pub).filter((x) => x.endsWith('.pdf'))) {
			const r = await run(read(f), { ocr: 'always', ocrEngine: nodeOcr });
			expect(r.text, f).not.toMatch(NOTE);
		}
	}, 180_000);
});

describe('document tables whose cells wrap (wrappedTables)', () => {
	for (const name of ['wrapped-tables', 'wrapped-tables-untagged'])
		it(`${name}: schedule, grid, glossary and a table across pages are tables; prose, lists and key/value lines stay (exact)`, async () => {
			expect((await run(read(`${name}.pdf`))).text).toBe(file(`${name}.expected.md`));
		});
	it('week numbers stay in their cells, wrapped topics join, header cells are never headings', async () => {
		const t = (await run(read('wrapped-tables.pdf'))).text;
		expect(t).toContain('| 2 | Jan 15 | Knives, pans, ovens, wooden spoons, and thermometers | 4, 5 | Quiz 1 |');
		expect(t).not.toMatch(/^#{3,} .*Week/m);
		expect(t).not.toMatch(/^\d+$/m);
	});
	it('the merged "Sales Growth" header cell is split', async () => {
		expect((await run(read('table-shapes.pdf'))).text).toContain('| **Year** | **Sales** | **Growth** |');
	});
	it('wrappedTables off: the schedule reads straight across as before, the header cell merges again', async () => {
		const t = (await run(read('wrapped-tables.pdf'), { features: { wrappedTables: false } })).text;
		expect(t).toContain('### Week Date Topic Chapters Assessments');
		expect((await run(read('table-shapes.pdf'), { features: { wrappedTables: false } })).text).toContain('| **Year** |  | **Sales Growth** |');
	});
});

describe('tables with a ruled header and no rules between body rows (wrappedTables)', () => {
	for (const name of ['header-ruled-tables', 'header-ruled-tables-untagged'])
		it(`${name}: one row per label, in a wrapped two-column table and a 7-column matrix (exact)`, async () => {
			const t = (await run(read(`${name}.pdf`))).text;
			expect(t).toBe(file(`${name}.expected.md`));
			expect(t).toContain('| **Joint Venture** | Two firms create a new company that they own and run together. | Partners disagree on goals and control. |');
			expect(t).toContain('| **Wholly Owned Subsidiary** | High | High | High | Low | No | No |');
		});
	it('never a body row holding several rows (several bold labels in one cell)', async () => {
		for (const name of ['header-ruled-tables', 'header-ruled-tables-untagged', 'wrapped-tables']) {
			const t = (await run(read(`${name}.pdf`))).text;
			// every body row's first cell holds at most one bold label
			const tables = t.split('\n\n').filter((b) => b.startsWith('| '));
			for (const tb of tables) for (const row of tb.split('\n').slice(2).filter((r) => r.startsWith('|'))) expect((row.split('|')[1]!.match(/\*\*[^*]+\*\*/g) ?? []).length, row).toBeLessThanOrEqual(1);
			expect(t).not.toContain('**Strategic Alliance Joint Venture');
		}
	});
	it('rows that cannot be told apart: that slide reads exactly as without wrappedTables', async () => {
		const section = (t: string) => t.slice(t.indexOf('## Two channels'));
		const on = (await run(read('header-ruled-tables.pdf'))).text;
		const off = (await run(read('header-ruled-tables.pdf'), { features: { wrappedTables: false } })).text;
		expect(section(on)).toBe(section(off));
		expect(section(on)).not.toContain('Regional sales Office network');
	});
});

describe('PowerPoint image attribution (creditLines, D20 extension)', () => {
	it('images off: the attributions are left out, the near-miss sentence stays (exact)', async () => {
		expect((await run(read('ppt-attribution.pdf'))).text).toBe(file('ppt-attribution.expected.md'));
	});
	it('images on: each attribution follows its picture; on a slide without a picture it stays in place', async () => {
		const r = await run(read('ppt-attribution.pdf'), { images: true });
		expect(r.text).toContain('![Figure 1](images/figure-1.png)\n\n[This Photo](https://example.com/photo-page) by Unknown Author is licensed under [CC BY-SA-NC]');
		expect(r.text).toContain('![Figure 2](images/figure-2.png)\n\nThis Picture by Jane Doe is licensed under CC BY');
		expect(r.text).toContain('The plant runs three shifts a day.\n\n[This Photo](https://example.com/photo-page) by Unknown Author');
		expect(r.text).toContain('![Figure 3](images/figure-3.png)\n\nThis photo shows the plant at night, after the second shift.');
	});
	it('creditLines off: the attributions are ordinary text', async () => {
		expect((await run(read('ppt-attribution.pdf'), { features: { creditLines: false } })).text).toContain('This Picture by Jane Doe is licensed under CC BY');
	});
});
