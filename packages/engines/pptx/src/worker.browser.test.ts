/**
 * The real PowerPoint engine inside a module Web Worker (no DOM), as in the app: exact Markdown and plain text,
 * images on, OCR Ask / Always with the self-hosted tesseract.js, errors and cancel; and no foreign message reaches
 * the page (tesseract.js keeps to its own nested worker).
 */
import { afterAll, describe, expect, it } from 'vitest';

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

const nm = new URL('../../../../node_modules/tesseract.js/package.json', import.meta.url).href.replace(/tesseract\.js\/package\.json$/, '');
const ocr = { workerPath: `${nm}tesseract.js/dist/worker.min.js`, corePath: `${nm}tesseract.js-core/`, langPath: `${nm}@tesseract.js-data/eng/4.0.0_best_int` };
const fixture = (name: string) => new URL(`../../../../fixtures/pptx/public/${name}`, import.meta.url).href;
const expected = async (name: string) => (await fetch(fixture(name))).text();

async function call(target: 'md' | 'txt', name: string, options: Record<string, unknown>, abort = false): Promise<Result> {
	const id = nextId++;
	const blob = await (await fetch(fixture(name))).blob();
	const input = { name, type: '', size: blob.size, format: name.endsWith('.ppt') ? 'ppt' : 'pptx', blob };
	return new Promise<Result>((resolve) => {
		const h = (e: MessageEvent) => {
			if (e.data?.id !== id) return;
			worker.removeEventListener('message', h);
			resolve(e.data);
		};
		worker.addEventListener('message', h);
		worker.postMessage({ id, target, input, options, ocr, abort });
	});
}
async function run(target: 'md' | 'txt', name: string, options: Record<string, unknown>) {
	const r = await call(target, name, options);
	if (!r.ok) throw new Error(`${r.code}: ${r.message}`);
	return r;
}

describe('pptx engine inside a module Web Worker', () => {
	it('Markdown: exact output, no DOM, progress per slide', async () => {
		const r = await run('md', 'titles-lists.pptx', { flavor: 'gfm', images: false, notes: 'include', ocr: 'off' });
		expect(r.hasDocument).toBe(false);
		expect(r.files.map((f) => f.path)).toEqual(['titles-lists.md']);
		expect(r.files[0]!.text).toBe(await expected('titles-lists.expected.md'));
		expect(r.labels.slice(0, 2)).toEqual(['Slide 1 of 5', 'Slide 2 of 5']);
	});

	it('symbols, equations (OMML and an OLE metafile), plain text', async () => {
		expect((await run('md', 'symbols.pptx', { ocr: 'off' })).files[0]!.text).toBe(await expected('symbols.expected.md'));
		const t = await run('txt', 'symbols.pptx', { ocr: 'off' });
		expect(t.files[0]!.path).toBe('symbols.txt');
		expect(t.files[0]!.text).toBe(await expected('symbols.expected.txt'));
	});

	it('speaker notes on and off; hidden slide note', async () => {
		expect((await run('md', 'notes.pptx', { notes: 'include', ocr: 'off' })).files[0]!.text).toBe(await expected('notes.expected.md'));
		expect((await run('md', 'notes.pptx', { notes: 'omit', ocr: 'off' })).files[0]!.text).toBe(await expected('notes.no-notes.md'));
		const h = await run('md', 'chart-hidden-footer.pptx', { ocr: 'off' });
		expect(h.warnings).toEqual(['1 hidden slide was left out, as PowerPoint does when it saves a PDF.']);
	});

	it('Include images: name.md + images/figure-N (PNG, JPEG, an EMF bitmap as PNG)', async () => {
		const r = await run('md', 'images.pptx', { images: true, ocr: 'ask' });
		expect(r.files.map((f) => [f.path, f.type])).toEqual([
			['images.md', 'text/markdown'],
			['images/figure-1.png', 'image/png'],
			['images/figure-2.png', 'image/png'],
			['images/figure-3.png', 'image/png']
		]);
		expect(r.files[0]!.text).toBe(await expected('images.images.md'));
		expect(r.files[3]!.head.slice(0, 4)).toEqual([0x89, 0x50, 0x4e, 0x47]);
	});

	it('equations: OLE previews read as text; an unreadable one drawn as SVG with images on', async () => {
		expect((await run('md', 'equations.pptx', { ocr: 'off' })).files[0]!.text).toBe(await expected('equations.expected.md'));
		const r = await run('md', 'equations.pptx', { images: true, ocr: 'off' });
		expect(r.files.map((f) => [f.path, f.type])).toEqual([
			['equations.md', 'text/markdown'],
			['images/equation-1.svg', 'image/svg+xml'],
			['images/equation-2.svg', 'image/svg+xml']
		]);
		expect(r.files[0]!.text).toBe(await expected('equations.images.md'));
	});

	it('OCR Ask: a one-click suggestion; Always: read with the self-hosted tesseract.js', async () => {
		const ask = await run('md', 'picture-text.pptx', { ocr: 'ask' });
		expect(ask.files[0]!.text).toBe(await expected('picture-text.expected.md'));
		expect(ask.suggestions).toEqual([{ id: 'pptx-ocr', message: '2 slides are pictures of text.', actionLabel: 'Read 2 slides with OCR', options: { ocr: 'always' } }]);
		const always = await run('md', 'picture-text.pptx', { ocr: 'always', ocrLanguage: 'eng' });
		expect(always.warnings).toEqual([]);
		expect(always.files[0]!.text).toBe(await expected('picture-text.ocr.md'));
		expect(always.suggestions).toEqual([]);
	});

	it('errors and cancel', async () => {
		expect(await call('md', 'damaged.pptx', {})).toMatchObject({ ok: false, code: 'corrupt-input' });
		expect(await call('md', 'password.pptx', {})).toMatchObject({ ok: false, code: 'password-protected' });
		expect(await call('md', 'old-format.ppt', {})).toMatchObject({ ok: false, code: 'unsupported-input' });
		expect(await call('md', 'titles-lists.pptx', {}, true)).toMatchObject({ ok: false, code: 'cancelled' });
	});

	it('no foreign message reached the page', () => expect(foreign).toEqual([]));
});
