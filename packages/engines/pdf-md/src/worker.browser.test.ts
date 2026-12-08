/**
 * The real engine inside a module Web Worker (no DOM), as in the app. Guards against worker-only bugs (pdf.js 6's
 * `document.baseURI` default broke every conversion there) and checks that pdf.js and tesseract.js keep their
 * messages to themselves: the page must see only the test worker's own `{ id }` replies.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { synthPdf, tj, unreadEquationOps, vectorChartOps } from './test-helpers.ts';

const worker = new Worker(new URL('./test-worker.ts', import.meta.url), { type: 'module' });
const foreign: unknown[] = [];
worker.addEventListener('message', (e) => {
	if (typeof e.data?.id !== 'number') foreign.push(e.data);
});
afterAll(() => worker.terminate());
let nextId = 1;

interface File {
	path: string;
	type: string;
	primary: boolean;
	size: number;
	text: string;
	head: number[];
}
type Result =
	| { ok: true; files: File[]; labels: string[]; suggestions: Array<{ id: string; message: string; actionLabel: string; options: Record<string, unknown> }>; warnings: string[]; hasDocument: boolean }
	| { ok: false; code: string; message: string };

// a real file as the anchor: Vite rewrites `new URL('dir/', import.meta.url)` and drops the trailing slash
const nm = new URL('../../../../node_modules/tesseract.js/package.json', import.meta.url).href.replace(/tesseract\.js\/package\.json$/, '');
const config = {
	cMapUrl: `${nm}pdfjs-dist/cmaps/`,
	standardFontDataUrl: `${nm}pdfjs-dist/standard_fonts/`,
	wasmUrl: `${nm}pdfjs-dist/wasm/`,
	iccUrl: `${nm}pdfjs-dist/iccs/`,
	ocr: { workerPath: `${nm}tesseract.js/dist/worker.min.js`, corePath: `${nm}tesseract.js-core/`, langPath: `${nm}@tesseract.js-data/eng/4.0.0_best_int` }
};

const fixture = (name: string) => new URL(`../../../../fixtures/pdf/public/${name}`, import.meta.url).href;

async function input(name: string, bytes?: Uint8Array) {
	const blob = bytes ? new Blob([bytes as BlobPart], { type: 'application/pdf' }) : await (await fetch(fixture(name))).blob();
	return { name, type: 'application/pdf', size: blob.size, format: 'pdf', blob };
}

async function run(target: 'md' | 'txt', name: string, options: Record<string, unknown>, bytes?: Uint8Array, tableOcr = true): Promise<Extract<Result, { ok: true }>> {
	const id = nextId++;
	const inp = await input(name, bytes);
	const r = await new Promise<Result>((resolve) => {
		const h = (e: MessageEvent) => {
			if (e.data?.id !== id) return;
			worker.removeEventListener('message', h);
			resolve(e.data);
		};
		worker.addEventListener('message', h);
		worker.postMessage({ id, target, input: inp, options, config: { ...config, features: { tableOcr } } });
	});
	if (!r.ok) throw new Error(`${r.code}: ${r.message}`);
	return r;
}

describe('pdf engine inside a module Web Worker', () => {
	it('Markdown: exact output, no DOM', async () => {
		const r = await run('md', 'two-columns-positioned.pdf', { flavor: 'gfm', pageBreaks: 'none', pages: '', ocr: 'off' });
		expect(r.hasDocument).toBe(false);
		expect(r.files.map((f) => f.path)).toEqual(['two-columns-positioned.md']);
		expect(r.files[0]!.text).toBe(await (await fetch(fixture('two-columns-positioned.expected.md'))).text());
		expect(r.labels).toContain('Page 1 of 1');
	});

	it('plain text', async () => {
		const r = await run('txt', 'table-and-lists.pdf', { pages: '' });
		expect(r.files[0]!.path).toBe('table-and-lists.txt');
		expect(r.files[0]!.text).toContain('- Design review');
	});

	it('Include images on: name.md + images/figure-1', async () => {
		const ops = tj('F1', 12, 72, 720, 'A chart of results:') + 'q 200 0 0 150 72 520 cm /Im1 Do Q\n' + tj('F1', 12, 72, 490, 'Text after the chart.');
		const r = await run('md', 'chart.pdf', { images: true, ocr: 'ask' }, synthPdf([{ ops }]));
		expect(r.files.map((f) => f.path)).toEqual(['chart.md', expect.stringMatching(/^images\/figure-1\.(png|jpg)$/)]);
		expect(r.files[0]!.text).toContain(`![Figure 1](${r.files[1]!.path})`);
		expect(r.files[1]!.size).toBeGreaterThan(100);
		// a gradient picture is not text: no OCR suggestion
		expect(r.suggestions).toEqual([]);
	});

	it('OCR "ask" suggests reading the scanned page, without loading OCR', async () => {
		const r = await run('md', 'scanned-page.pdf', { ocr: 'ask' });
		expect(r.suggestions).toEqual([{ id: 'pdf-ocr', message: '1 page is a picture of text.', actionLabel: 'Read 1 page with OCR', options: { ocr: 'always' } }]);
		expect(r.files[0]!.text).toContain('has no text');
		expect(performance.getEntriesByType('resource').some((e) => /tesseract/.test(e.name))).toBe(false);
	});

	it('OCR "always": tesseract.js runs in a nested worker from our origin and reads the scanned page', async () => {
		const r = await run('md', 'scanned-page.pdf', { ocr: 'always', ocrLanguage: 'eng' });
		expect(r.warnings).toEqual([]);
		expect(r.files[0]!.text).toBe(await (await fetch(fixture('scanned-page.expected.md'))).text());
		expect(r.labels.some((l) => /OCR/.test(l))).toBe(true);
	}, 120_000);

	it('OCR "off": no suggestion, the note stays', async () => {
		const r = await run('md', 'scanned-page.pdf', { ocr: 'off' });
		expect(r.suggestions).toEqual([]);
		expect(r.files[0]!.text).toContain('has no text');
	});

	it('Include images on (iteration 4): a vector chart and an unread equation are rendered with OffscreenCanvas', async () => {
		const c = await run('md', 'vector.pdf', { images: true, ocr: 'off' }, synthPdf([{ ops: vectorChartOps() }]));
		expect(c.files.map((f) => f.path)).toEqual(['vector.md', 'images/figure-1.png']);
		expect(c.files[0]!.text).toBe('# Prices over time\n\n![Figure 1](images/figure-1.png)\n\nThe price falls when market rates rise.\n');
		expect(c.files[1]!.head).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
		expect(c.files[1]!.size).toBeGreaterThan(500);
		const e = await run('md', 'eq.pdf', { images: true, ocr: 'off' }, synthPdf([{ ops: unreadEquationOps() }]));
		expect(e.files.map((f) => f.path)).toEqual(['eq.md', 'images/equation-1.png']);
		expect(e.files[0]!.text).toContain('y = ![Equation 1](images/equation-1.png)');
		const off = await run('md', 'eq.pdf', { ocr: 'off' }, synthPdf([{ ops: unreadEquationOps() }]));
		expect(off.files.map((f) => f.path)).toEqual(['eq.md']);
		expect(off.files[0]!.text).toContain('y = *[Equation]*');
	});

	it('OCR "always" (iteration 4): the table screenshot becomes a Markdown table (browser OCR word boxes)', async () => {
		const r = await run('md', 'table-screenshot.pdf', { ocr: 'always', ocrLanguage: 'eng' }, undefined, true);
		expect(r.warnings).toEqual([]);
		expect(r.files[0]!.text).toBe(await (await fetch(fixture('table-screenshot.expected.md'))).text());
	}, 120_000);

	it('no foreign messages reached the page (pdf.js / tesseract.js stay on their own channels)', () => {
		expect(foreign).toEqual([]);
	});
});
