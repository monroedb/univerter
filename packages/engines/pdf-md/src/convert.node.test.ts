/**
 * The full pipeline in Node with pdfjs-dist's legacy build, on the public fixtures (exact ground truth), plus the
 * error paths. Public fixtures only (your own PDFs: local-corpus.node.test.ts).
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { scoreMarkdown } from '../../../../scripts/lib/score.ts';
import { convertPdf } from './convert.ts';
import type { PdfjsLib } from './extract.ts';
import { encryptedPdf } from './test-helpers.ts';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const pub = `${root}fixtures/pdf/public/`;
const pdfjsDir = `${root}node_modules/pdfjs-dist/`;
const pdfjs = (await import(`${pdfjsDir}legacy/build/pdf.mjs`)) as unknown as PdfjsLib;
const assets = { cMapUrl: `${pdfjsDir}cmaps/`, standardFontDataUrl: `${pdfjsDir}standard_fonts/`, wasmUrl: `${pdfjsDir}wasm/` };
const run = (bytes: Uint8Array, o: Partial<Parameters<typeof convertPdf>[2]> = {}) => convertPdf(pdfjs, bytes, { target: 'md', assets, ...o });
const read = (name: string) => new Uint8Array(readFileSync(pub + name));

describe('public fixtures', () => {
	const names = readdirSync(pub).filter((f) => f.endsWith('.expected.md')).map((f) => f.replace('.expected.md', ''));
	for (const name of names) {
		// pictures of text: read with OCR (iteration3 / iteration4 node tests)
		if (['scanned-page', 'slide-screenshot', 'table-screenshot', 'ocr-overlap', 'textless-slides', 'textless-document'].includes(name)) continue;
		it(`${name} scores at least 0.90 against its ground truth`, async () => {
			const r = await run(read(`${name}.pdf`));
			const s = scoreMarkdown(r.text, readFileSync(`${pub}${name}.expected.md`, 'utf8'));
			expect(s.overall).toBeGreaterThanOrEqual(0.9);
			expect(s.defects.pua).toBe(0);
		});
	}
	it('reads positioned columns in reading order, not content-stream order (exact output)', async () => {
		const r = await run(read('two-columns-positioned.pdf'));
		expect(r.text).toBe(readFileSync(`${pub}two-columns-positioned.expected.md`, 'utf8'));
	});
	it('notes a scanned page instead of inventing text', async () => {
		const r = await run(read('scanned-page.pdf'));
		expect(r.text).toBe('*[Page 1 has no text. Turn on OCR to read it.]*\n');
	});
	it('honours a page range and reports progress per page', async () => {
		const labels: string[] = [];
		const r = await run(read('running-header-footer.pdf'), { pages: '2-3', onProgress: (_f, l) => l && labels.push(l) });
		expect(r.pages).toBe(2);
		expect(r.text).not.toContain('Staffing');
		expect(r.text).toContain('Delivery');
		expect(labels).toContain('Page 1 of 2');
		expect(labels).toContain('Page 2 of 2');
	});
	it('produces plain text without Markdown syntax', async () => {
		const r = await run(read('table-and-lists.pdf'), { target: 'txt' });
		expect(r.text).toContain('Project Checklist\n');
		expect(r.text).not.toMatch(/^#/m);
		expect(r.text).toContain('- Design review');
	});
});

describe('errors', () => {
	it('password-protected', async () => {
		await expect(run(encryptedPdf())).rejects.toMatchObject({ code: 'password-protected' });
	});
	it('not a PDF', async () => {
		await expect(run(new TextEncoder().encode('this is not a pdf at all'))).rejects.toMatchObject({ code: 'corrupt-input' });
	});
	it('empty file', async () => {
		await expect(run(new Uint8Array(0))).rejects.toMatchObject({ code: 'empty-input' });
	});
	it('cancel is checked between pages', async () => {
		const ac = new AbortController();
		const p = run(read('running-header-footer.pdf'), { signal: ac.signal, onProgress: (_f, l) => l === 'Page 2 of 3' && ac.abort() });
		await expect(p).rejects.toMatchObject({ code: 'cancelled' });
	});
	it('a page range outside the document', async () => {
		await expect(run(read('hyphenation.pdf'), { pages: '5-9' })).rejects.toMatchObject({ code: 'invalid-options' });
	});
});
