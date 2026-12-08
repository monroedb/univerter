/// <reference types="vite/client" />
import type { OutputFile, SerializedError } from '@univerter/core';
import { afterAll, describe, expect, it } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import type { DocsAssets } from './assets.ts';
import type { DocsConversion } from './engine.ts';
import sampleMdUrl from '../../../../fixtures/docs/public/sample.md?url';
import reportDocxUrl from '../../../../fixtures/docs/public/report.docx?url';
import reportMdUrl from '../../../../fixtures/docs/public/expected/report.md?url';
import pageHtmlUrl from '../../../../fixtures/docs/public/page.html?url';
import pageMdUrl from '../../../../fixtures/docs/public/expected/page.md?url';
import encryptedUrl from '../../../../fixtures/docs/public/encrypted.pdf?url';
import truncatedUrl from '../../../../fixtures/docs/public/truncated.pdf?url';
import notPdfUrl from '../../../../fixtures/docs/public/not-a-pdf.pdf?url';
import hugeUrl from '../../../../fixtures/docs/public/huge-page.pdf?url';
import tablePdfUrl from '../../../../fixtures/pdf/public/table-and-lists.pdf?url';
import threePagesUrl from '../../../../fixtures/pdf/public/running-header-footer.pdf?url';

// pdf.js files straight from node_modules (the app serves copies at /engines/pdfjs/).
const pdfjsBase = pdfWorkerUrl.replace(/legacy\/build\/pdf\.worker\.min\.mjs.*$/, '');
const assets: DocsAssets = {
	pdfjsWorker: pdfWorkerUrl,
	pdfjsCMaps: `${pdfjsBase}cmaps/`,
	pdfjsStandardFonts: `${pdfjsBase}standard_fonts/`,
	pdfjsWasm: `${pdfjsBase}wasm/`,
	pdfjsIccs: `${pdfjsBase}iccs/`
};
pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const worker = new Worker(new URL('./test-worker.ts', import.meta.url), { type: 'module' });
afterAll(() => worker.terminate());
let nextId = 1;

interface Result {
	outputs?: OutputFile[];
	error?: SerializedError;
	progress: number[];
	labels: string[];
}

function run(kind: DocsConversion, name: string, format: string, blob: Blob, options: Record<string, unknown>, cancelAt?: number): Promise<Result> {
	const id = nextId++;
	const progress: number[] = [];
	const labels: string[] = [];
	return new Promise((resolve) => {
		const onMessage = (ev: MessageEvent) => {
			if (ev.data.id !== id) return;
			if (typeof ev.data.progress === 'number') {
				progress.push(ev.data.progress);
				if (ev.data.label) labels.push(ev.data.label);
				if (cancelAt !== undefined && ev.data.progress >= cancelAt) worker.postMessage({ cancel: id });
				return;
			}
			worker.removeEventListener('message', onMessage);
			resolve({ ...ev.data, progress, labels });
		};
		worker.addEventListener('message', onMessage);
		worker.postMessage({ id, kind, name, format, blob, options, assets });
	});
}

const fetchBlob = async (url: string) => (await fetch(url)).blob();

async function openPdf(blob: Blob) {
	return pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false } as Parameters<typeof pdfjs.getDocument>[0]).promise;
}

async function pageText(doc: Awaited<ReturnType<typeof openPdf>>): Promise<string> {
	let text = '';
	for (let i = 1; i <= doc.numPages; i++) {
		const content = await (await doc.getPage(i)).getTextContent();
		text += content.items.map((it) => ('str' in it ? it.str + (it.hasEOL ? '\n' : '') : '')).join('') + '\n';
	}
	return text;
}

async function imageSize(blob: Blob): Promise<{ width: number; height: number }> {
	const bmp = await createImageBitmap(blob);
	const size = { width: bmp.width, height: bmp.height };
	bmp.close();
	return size;
}

const mdOptions = { paper: 'a4', typeface: 'serif' };

describe('Markdown → PDF in a Web Worker', () => {
	it('produces a print-quality A4 PDF with selectable text, embedded fonts, links and headings', async () => {
		const t0 = performance.now();
		const r = await run('md-to-pdf', 'sample.md', 'md', await fetchBlob(sampleMdUrl), mdOptions);
		expect(r.error).toBeUndefined();
		const pdf = r.outputs![0]!;
		expect(pdf.path).toBe('sample.pdf');
		expect(pdf.type).toBe('application/pdf');
		const bytes = new Uint8Array(await pdf.blob.arrayBuffer());
		const raw = new TextDecoder('latin1').decode(bytes);
		console.log(`[bench] sample.md → ${(bytes.length / 1024).toFixed(0)} KB PDF in ${(performance.now() - t0).toFixed(0)} ms (first run, fonts + pdfmake loaded)`);
		expect(raw.startsWith('%PDF-')).toBe(true);
		expect(raw).toContain('/FontFile2'); // embedded (subsetted) TrueType fonts
		expect(raw).not.toMatch(/\/BaseFont\s*\/(Helvetica|Times|Courier)/);
		const doc = await openPdf(pdf.blob);
		const page = await doc.getPage(1);
		expect(page.view.map(Math.round)).toEqual([0, 0, 595, 842]);
		const text = await pageText(doc);
		for (const s of ['Univerter sample document', 'Ordered list starting at three', 'Engineer', 'def greet(name: str)', 'A block quote with', 'Ελληνικά', 'Русский текст', 'Tiếng Việt', 'Čeština']) {
			expect(text).toContain(s);
		}
		// Raw HTML blocks are reduced to their text (a PDF has no scripting; nothing is interpreted).
		expect(text).toContain("alert('not run')");
		expect(text).not.toContain('<script');
		const dests = await doc.getDestinations();
		expect([...dests.keys()]).toEqual(expect.arrayContaining(['lists', 'code-blocks']));
		// Headings become PDF bookmarks: h1 at the top, h2 nested under it.
		const outline = (await doc.getOutline())!;
		expect(outline.map((o) => o.title)).toEqual(['Univerter sample document']);
		expect(outline[0]!.items.map((o) => o.title)).toEqual(['Lists', 'Table', 'Code blocks', 'Image and raw HTML', 'Other scripts']);
		const links = (await page.getAnnotations()).filter((a) => a.subtype === 'Link');
		expect(links.some((a) => a.url === 'https://example.com/docs')).toBe(true);
		expect(links.some((a) => typeof a.url === 'string' && a.url.startsWith('javascript'))).toBe(false);
		const info = (await doc.getMetadata()).info as { Title?: string };
		expect(info.Title).toBe('Univerter sample document');
		expect(r.progress.at(-1)).toBe(1);
	}, 60_000);

	it('US Letter + sans, and a second run reuses the loaded fonts (fast, batchable)', async () => {
		const t0 = performance.now();
		const r = await run('md-to-pdf', 'notes.md', 'md', new Blob(['# Notes\n\nSans text with **bold** and `code`.\n']), { paper: 'letter', typeface: 'sans' });
		const ms = performance.now() - t0;
		console.log(`[bench] small md → PDF (warm) in ${ms.toFixed(0)} ms`);
		expect(r.error).toBeUndefined();
		const doc = await openPdf(r.outputs![0]!.blob);
		expect((await doc.getPage(1)).view.map(Math.round)).toEqual([0, 0, 612, 792]);
		expect(await pageText(doc)).toContain('Sans text with bold and code');
	}, 30_000);

	it('a long document paginates with page numbers', async () => {
		const md = Array.from({ length: 60 }, (_, i) => `## Section ${i + 1}\n\n${'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(8)}\n`).join('\n');
		const r = await run('md-to-pdf', 'long.md', 'md', new Blob([md]), mdOptions);
		const doc = await openPdf(r.outputs![0]!.blob);
		expect(doc.numPages).toBeGreaterThan(5);
		const last = await pageText(doc);
		expect(last).toContain(`${doc.numPages} / ${doc.numPages}`);
	}, 60_000);
});

describe('DOCX/HTML → Markdown in a Web Worker (no DOMParser there)', () => {
	it('DOCX → Markdown with images', async () => {
		const r = await run('docx-to-md', 'report.docx', 'docx', await fetchBlob(reportDocxUrl), { flavor: 'gfm', images: true });
		expect(r.error).toBeUndefined();
		expect(r.outputs!.map((o) => o.path)).toEqual(['report.md', 'images/image-1.png']);
		expect(await r.outputs![0]!.blob.text()).toBe(await (await fetchBlob(reportMdUrl)).text());
	});

	it('HTML → Markdown', async () => {
		const r = await run('html-to-md', 'page.html', 'html', await fetchBlob(pageHtmlUrl), { flavor: 'gfm' });
		expect(r.error).toBeUndefined();
		expect(await r.outputs![0]!.blob.text()).toBe(await (await fetchBlob(pageMdUrl)).text());
	});

	it('Markdown → HTML', async () => {
		const r = await run('md-to-html', 'sample.md', 'md', await fetchBlob(sampleMdUrl), { flavor: 'gfm', standalone: true });
		const html = await r.outputs![0]!.blob.text();
		expect(html).toContain('<h1 id="univerter-sample-document">');
		expect(html).not.toContain('<script>');
	});
});

describe('PDF → PNG/JPG in a Web Worker (OffscreenCanvas)', () => {
	it('renders every page to PNG at 72 dpi with page-numbered names', async () => {
		const r = await run('pdf-to-png', 'running-header-footer.pdf', 'pdf', await fetchBlob(threePagesUrl), { dpi: '72', pages: '' });
		expect(r.error).toBeUndefined();
		expect(r.outputs!.map((o) => o.path)).toEqual(['running-header-footer-page-001.png', 'running-header-footer-page-002.png', 'running-header-footer-page-003.png']);
		expect(r.outputs![0]!.primary).toBe(true);
		const head = new Uint8Array(await r.outputs![0]!.blob.slice(0, 8).arrayBuffer());
		expect([...head]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
		const doc = await openPdf(await fetchBlob(threePagesUrl));
		const [, , w, h] = (await doc.getPage(1)).view;
		expect(await imageSize(r.outputs![0]!.blob)).toEqual({ width: Math.floor(w!), height: Math.floor(h!) });
	}, 60_000);

	it('the rendered page is not blank (text was drawn with the embedded fonts)', async () => {
		const r = await run('pdf-to-png', 'table-and-lists.pdf', 'pdf', await fetchBlob(tablePdfUrl), { dpi: '72', pages: '1' });
		const bmp = await createImageBitmap(r.outputs![0]!.blob);
		const canvas = new OffscreenCanvas(bmp.width, bmp.height);
		const ctx = canvas.getContext('2d')!;
		ctx.drawImage(bmp, 0, 0);
		const data = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
		let dark = 0;
		for (let i = 0; i < data.length; i += 4) if (data[i]! < 100 && data[i + 1]! < 100 && data[i + 2]! < 100) dark++;
		expect(dark / (data.length / 4)).toBeGreaterThan(0.005);
	}, 30_000);

	it('page range, 150 dpi and JPG quality', async () => {
		const blob = await fetchBlob(threePagesUrl);
		const hi = await run('pdf-to-jpg', 'r.pdf', 'pdf', blob, { dpi: '150', pages: '2-', quality: 95 });
		const lo = await run('pdf-to-jpg', 'r.pdf', 'pdf', blob, { dpi: '150', pages: '2-', quality: 30 });
		expect(hi.outputs!.map((o) => o.path)).toEqual(['r-page-002.jpg', 'r-page-003.jpg']);
		expect(hi.outputs![0]!.type).toBe('image/jpeg');
		expect(lo.outputs![0]!.blob.size).toBeLessThan(hi.outputs![0]!.blob.size);
		const doc = await openPdf(blob);
		const [, , w] = (await doc.getPage(2)).view;
		expect((await imageSize(hi.outputs![0]!.blob)).width).toBe(Math.floor((w! * 150) / 72));
	}, 60_000);

	it('300 dpi output size', async () => {
		const t0 = performance.now();
		const r = await run('pdf-to-png', 't.pdf', 'pdf', await fetchBlob(tablePdfUrl), { dpi: '300', pages: '' });
		console.log(`[bench] 1 page @300 dpi PNG: ${(r.outputs![0]!.blob.size / 1024).toFixed(0)} KB in ${(performance.now() - t0).toFixed(0)} ms`);
		const doc = await openPdf(await fetchBlob(tablePdfUrl));
		const [, , w] = (await doc.getPage(1)).view;
		expect((await imageSize(r.outputs![0]!.blob)).width).toBe(Math.floor((w! * 300) / 72));
	}, 60_000);

	it('scales a huge page down instead of crashing', async () => {
		const r = await run('pdf-to-png', 'huge-page.pdf', 'pdf', await fetchBlob(hugeUrl), { dpi: '300', pages: '' });
		expect(r.error).toBeUndefined();
		const { width, height } = await imageSize(r.outputs![0]!.blob);
		expect(width * height).toBeLessThanOrEqual(40_000_000);
		expect(width).toBeGreaterThan(5000);
		expect(r.labels.some((l) => l.includes('reduced'))).toBe(true);
	}, 60_000);

	it('password-protected, damaged and fake PDFs give readable errors', async () => {
		const enc = await run('pdf-to-png', 'e.pdf', 'pdf', await fetchBlob(encryptedUrl), { dpi: '72', pages: '' });
		expect(enc.error?.code).toBe('password-protected');
		expect(enc.error?.message).toBe('This PDF is password-protected.');
		const bad = await run('pdf-to-png', 't.pdf', 'pdf', await fetchBlob(truncatedUrl), { dpi: '72', pages: '' });
		// pdf.js recovers what it can from a truncated file; it must either render something or say it's damaged.
		expect(bad.outputs?.length ?? bad.error?.code).toSatisfy((v: unknown) => v === 'corrupt-input' || (typeof v === 'number' && v > 0));
		const fake = await run('pdf-to-png', 'n.pdf', 'pdf', await fetchBlob(notPdfUrl), { dpi: '72', pages: '' });
		expect(fake.error?.code).toBe('corrupt-input');
	}, 30_000);

	it('a page range outside the document is an option error', async () => {
		const r = await run('pdf-to-png', 't.pdf', 'pdf', await fetchBlob(tablePdfUrl), { dpi: '72', pages: '5-9' });
		expect(r.error?.code).toBe('invalid-options');
		expect(r.error?.message).toContain('this PDF has 1 page');
	});

	it('cancel stops between pages', async () => {
		const r = await run('pdf-to-png', 'r.pdf', 'pdf', await fetchBlob(threePagesUrl), { dpi: '300', pages: '' }, 0.3);
		expect(r.error?.code).toBe('cancelled');
		expect(r.outputs).toBeUndefined();
	}, 60_000);
});
