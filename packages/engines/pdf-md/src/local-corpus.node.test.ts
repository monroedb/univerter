/**
 * Invariants on your own PDFs (D14, D15, D17, D18, D22). Drop any PDFs, slide decks especially, into
 * `fixtures/pdf/local/` (gitignored, never committed) and these run over every one of them; with none there, the whole
 * suite is skipped. The checks are content-free: they never quote a file, so any private set of documents can be used.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { convertPdf } from './convert.ts';
import type { PdfjsLib } from './extract.ts';
import { nodeOcr } from './ocr-node.ts';
import { realTextKept } from './test-helpers.ts';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const dir = `${root}fixtures/pdf/local/`;
const FILES = existsSync(dir) ? readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.pdf')).sort() : [];
const pdfjsDir = `${root}node_modules/pdfjs-dist/`;
const pdfjs = (await import(`${pdfjsDir}legacy/build/pdf.mjs`)) as unknown as PdfjsLib;
const assets = { cMapUrl: `${pdfjsDir}cmaps/`, standardFontDataUrl: `${pdfjsDir}standard_fonts/`, wasmUrl: `${pdfjsDir}wasm/` };

const cache = new Map<string, Promise<string>>();
function convert(f: string, ocr: 'off' | 'ask' | 'always' = 'ask') {
	const key = `${f}:${ocr}`;
	if (!cache.has(key)) cache.set(key, convertPdf(pdfjs, new Uint8Array(readFileSync(dir + f)), { target: 'md', assets, ocr, ocrEngine: nodeOcr }).then((r) => r.text));
	return cache.get(key)!;
}

describe.skipIf(!FILES.length)('your own PDFs in fixtures/pdf/local/ (skipped when there are none)', () => {
	it('one "#" title; "###" only directly under a "##" and short; nothing deeper (D14)', async () => {
		for (const f of FILES) {
			const lines = (await convert(f)).split('\n').filter((l) => l.trim());
			lines.forEach((l, i) => {
				if (!l.startsWith('### ')) return;
				expect(lines[i - 1], `${f}: ${l}`).toMatch(/^## /);
				expect(l.slice(4).split(/\s+/).length).toBeLessThanOrEqual(12);
				expect(l).not.toMatch(/[.:;,]$/);
			});
			expect(lines.filter((l) => /^#{4,} /.test(l)), f).toEqual([]);
			expect(lines.filter((l) => l.startsWith('# ')), f).toHaveLength(1);
		}
	}, 120_000);

	it('no picture-text soup, no private-use glyphs and no bare number lines', async () => {
		for (const f of FILES) {
			const text = await convert(f);
			expect(text, f).not.toMatch(/<br\s*\/?>|Start of picture text/i);
			expect(text, f).not.toMatch(/[-]/);
			expect(text.split('\n').filter((l) => /^\s*\d{1,4}\s*$/.test(l)), f).toEqual([]);
		}
	}, 120_000);

	it('OCR only fills pictures: every real line of the OCR-off output is kept, in order (D18)', async () => {
		for (const f of FILES) expect(realTextKept(await convert(f, 'off'), await convert(f, 'always')), f).toBeNull();
	}, 300_000);

	it('the "Turn on OCR" note never appears with OCR always (D22)', async () => {
		for (const f of FILES) expect(await convert(f, 'always'), f).not.toMatch(/has no text\. Turn on OCR/);
	}, 300_000);
});
