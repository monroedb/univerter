/**
 * D26: never an empty file for a PDF that has text, or when pdf.js reported errors.
 *
 * The real failure: on macOS 15 (system WebKit ≈ Safari 18.6) pdf.js 6's modern build called built-ins that engine
 * lacks (`Map.prototype.getOrInsertComputed`, `Math.sumPrecise`); every page failed, the engine skipped each one, and
 * the user got an empty .md with no error. Reproduced here in a Node process without those built-ins.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ConversionError } from '@univerter/core';
import { convertPdf, EMPTY_RESULT_MESSAGE, guardEmpty } from './convert.ts';
import type { PdfjsLib } from './extract.ts';
import { item, page, synthPdf, tj } from './test-helpers.ts';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const pdfjsDir = `${root}node_modules/pdfjs-dist/`;
const assets = { cMapUrl: `${pdfjsDir}cmaps/`, standardFontDataUrl: `${pdfjsDir}standard_fonts/`, wasmUrl: `${pdfjsDir}wasm/` };
const fixture = () => new Uint8Array(readFileSync(`${root}fixtures/pdf/public/table-and-lists.pdf`));

const thrown = (f: () => void): unknown => {
	try {
		f();
	} catch (e) {
		return e;
	}
	return undefined;
};

describe('guardEmpty', () => {
	const textPage = page(1, [item('Quarterly plan', 72, 100)]);
	const blank = page(1, []);

	it('refuses an empty result when pdf.js failed on a page', () => {
		const e = thrown(() => guardEmpty('\n', [blank], ['page 1: x.getOrInsertComputed is not a function']));
		expect(e).toBeInstanceOf(ConversionError);
		expect((e as ConversionError).message).toBe(EMPTY_RESULT_MESSAGE);
		expect((e as ConversionError).detail).toContain('pdf.js failed on 1 of 1 pages');
	});
	it('refuses an empty result for a PDF whose pages have text', () => {
		const e = thrown(() => guardEmpty('', [textPage], []));
		expect((e as ConversionError).message).toBe(EMPTY_RESULT_MESSAGE);
		expect((e as ConversionError).detail).toContain('text on 1 pages');
	});
	it('lets a PDF with no text and no errors give its empty result', () => {
		expect(thrown(() => guardEmpty('\n', [blank, blank], []))).toBeUndefined();
	});
	it('never touches a result that has text, even after a failed page', () => {
		expect(thrown(() => guardEmpty('# Plan\n', [textPage, blank], ['page 2: broken']))).toBeUndefined();
	});
});

/**
 * Convert in a fresh Node process whose JS engine lacks the new built-ins from the start (as an older WebKit does), with
 * pdf.js's modern or legacy build. A fresh process matters: the legacy build installs its polyfills when it loads.
 */
function withoutBuiltIns(build: 'build' | 'legacy/build'): { ok: boolean; text?: string; message?: string; detail?: string } {
	const script = `
		delete Map.prototype.getOrInsertComputed; delete WeakMap.prototype.getOrInsertComputed; delete Math.sumPrecise;
		const { convertPdf } = await import(${JSON.stringify(`${root}packages/engines/pdf-md/src/convert.ts`)});
		const pdfjs = await import(${JSON.stringify(`${pdfjsDir}${build}/pdf.mjs`)});
		const { readFileSync } = await import('node:fs');
		const data = new Uint8Array(readFileSync(${JSON.stringify(`${root}fixtures/pdf/public/table-and-lists.pdf`)}));
		const out = await convertPdf(pdfjs, data, { target: 'md', assets: ${JSON.stringify(assets)} })
			.then((r) => ({ ok: true, text: r.text }), (e) => ({ ok: false, message: e.message, detail: e.detail }));
		process.stdout.write(JSON.stringify(out));`;
	const r = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], { encoding: 'utf8', timeout: 60_000 });
	if (r.status !== 0) throw new Error(`child failed: ${r.stderr}`);
	return JSON.parse(r.stdout);
}

describe('a browser without the new built-ins (older Safari / macOS 15 WebKit)', () => {
	it('the modern build fails there, and the engine shows an error instead of writing an empty file', () => {
		const r = withoutBuiltIns('build');
		expect(r.ok).toBe(false);
		expect(r.message).toBe(EMPTY_RESULT_MESSAGE);
		expect(r.detail).toMatch(/pdf\.js failed on \d+ of \d+ pages .*(getOrInsertComputed|sumPrecise)/);
	});

	it('the legacy build (what the app ships) reads the same PDF exactly as with the built-ins', async () => {
		const legacy = (await import(`${pdfjsDir}legacy/build/pdf.mjs`)) as unknown as PdfjsLib;
		const normal = (await convertPdf(legacy, fixture(), { target: 'md', assets })).text;
		const r = withoutBuiltIns('legacy/build');
		expect(normal.length).toBeGreaterThan(100);
		expect(r).toEqual({ ok: true, text: normal });
	});
});

it('a PDF with only blank pages still converts (empty output, no error)', async () => {
	const legacy = (await import(`${pdfjsDir}legacy/build/pdf.mjs`)) as unknown as PdfjsLib;
	const r = await convertPdf(legacy, synthPdf([{ ops: '' }, { ops: '' }]), { target: 'md', assets });
	expect(r.text.trim()).toBe('');
	// and one with text converts as before
	const t = await convertPdf(legacy, synthPdf([{ ops: tj('F1', 12, 72, 700, 'Hello there') }]), { target: 'txt', assets });
	expect(t.text).toContain('Hello there');
});
