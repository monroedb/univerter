/**
 * The real Engine in a real browser (system Chrome): pdf.js from the package with its nested worker, assets served
 * by Vite from node_modules, a public fixture in, Markdown out.
 */
import type { ConvertContext, InputFile } from '@univerter/core';
import { ConversionError } from '@univerter/core';
import { describe, expect, it } from 'vitest';
import { configurePdfEngine, createPdfEngine } from './engine.ts';
import { encryptedPdf, synthPdf, tj, unreadEquationOps, vectorChartOps } from './test-helpers.ts';

// a real file as the anchor: Vite rewrites `new URL('dir/', import.meta.url)` and drops the trailing slash
const nm = new URL('../../../../node_modules/pdfjs-dist/package.json', import.meta.url).href.replace(/package\.json$/, '');
configurePdfEngine({ cMapUrl: `${nm}cmaps/`, standardFontDataUrl: `${nm}standard_fonts/`, wasmUrl: `${nm}wasm/`, iccUrl: `${nm}iccs/` });

const fixture = (name: string) => new URL(`../../../../fixtures/pdf/public/${name}`, import.meta.url).href;

function ctx(signal = new AbortController().signal, labels: string[] = []): ConvertContext {
	return {
		signal,
		onProgress: (_f, l) => {
			if (l) labels.push(l);
		},
		throwIfAborted: () => {
			if (signal.aborted) throw new ConversionError('cancelled');
		}
	};
}

async function input(name: string, bytes?: Uint8Array): Promise<InputFile> {
	const blob = bytes ? new Blob([bytes as BlobPart], { type: 'application/pdf' }) : await (await fetch(fixture(name))).blob();
	return { name, type: 'application/pdf', size: blob.size, format: 'pdf', blob };
}

describe('pdf-to-md engine in the browser', () => {
	it('converts a positioned two-column PDF to the exact expected Markdown', async () => {
		const labels: string[] = [];
		const out = await createPdfEngine('md').convert(await input('two-columns-positioned.pdf'), { flavor: 'gfm', pageBreaks: 'none', pages: '' }, ctx(undefined, labels));
		expect(out).toHaveLength(1);
		expect(out[0]!.path).toBe('two-columns-positioned.md');
		expect(out[0]!.type).toBe('text/markdown');
		const expected = await (await fetch(fixture('two-columns-positioned.expected.md'))).text();
		expect(await out[0]!.blob.text()).toBe(expected);
		expect(labels).toContain('Page 1 of 1');
	});
	it('converts to plain text', async () => {
		const out = await createPdfEngine('txt').convert(await input('table-and-lists.pdf'), { pages: '' }, ctx());
		expect(out[0]!.path).toBe('table-and-lists.txt');
		const text = await out[0]!.blob.text();
		expect(text).toContain('- Design review');
		expect(text).not.toMatch(/^#/m);
	});
	it('reports password-protected and corrupt files with precise codes', async () => {
		const engine = createPdfEngine('md');
		await expect(engine.convert(await input('locked.pdf', encryptedPdf()), {}, ctx())).rejects.toMatchObject({ code: 'password-protected' });
		await expect(engine.convert(await input('junk.pdf', new TextEncoder().encode('not a pdf')), {}, ctx())).rejects.toMatchObject({ code: 'corrupt-input' });
	});
	it('returns name.md (primary) plus images/figure-N when "Include images" is on', async () => {
		const ops = tj('F1', 12, 72, 720, 'A chart of results:') + 'q 200 0 0 150 72 520 cm /Im1 Do Q\n' + tj('F1', 12, 72, 490, 'Text after the chart.');
		const pdf = synthPdf([{ ops }]);
		const out = await createPdfEngine('md').convert(await input('chart.pdf', pdf), { flavor: 'gfm', images: true }, ctx());
		expect(out.map((f) => f.path)).toEqual(['chart.md', expect.stringMatching(/^images\/figure-1\.(png|jpg)$/)]);
		expect(out[0]!.primary).toBe(true);
		const md = await out[0]!.blob.text();
		expect(md).toContain(`![Figure 1](${out[1]!.path})`);
		expect(out[1]!.blob.size).toBeGreaterThan(100);
		expect(out[1]!.type).toMatch(/^image\/(png|jpeg)$/);
		// off by default: one file, placeholder
		const plain = await createPdfEngine('md').convert(await input('chart.pdf', synthPdf([{ ops }])), {}, ctx());
		expect(plain).toHaveLength(1);
		expect(await plain[0]!.blob.text()).toContain('*[Figure]*');
	});
	it('Include images (iteration 4): a vector chart and an unread equation become PNG files; off keeps the placeholders', async () => {
		const sig = async (b: Blob) => [...new Uint8Array(await b.slice(0, 8).arrayBuffer())];
		const chart = await createPdfEngine('md').convert(await input('vector.pdf', synthPdf([{ ops: vectorChartOps() }])), { images: true }, ctx());
		expect(chart.map((f) => f.path)).toEqual(['vector.md', 'images/figure-1.png']);
		expect(await chart[0]!.blob.text()).toBe('# Prices over time\n\n![Figure 1](images/figure-1.png)\n\nThe price falls when market rates rise.\n');
		expect(await sig(chart[1]!.blob)).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
		expect(chart[1]!.type).toBe('image/png');
		const eq = await createPdfEngine('md').convert(await input('eq.pdf', synthPdf([{ ops: unreadEquationOps() }])), { images: true }, ctx());
		expect(eq.map((f) => f.path)).toEqual(['eq.md', 'images/equation-1.png']);
		expect(await eq[0]!.blob.text()).toContain('y = ![Equation 1](images/equation-1.png)');
		expect(await sig(eq[1]!.blob)).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
		const off = await createPdfEngine('md').convert(await input('vector.pdf', synthPdf([{ ops: vectorChartOps() }])), {}, ctx());
		expect(off).toHaveLength(1);
		expect(await off[0]!.blob.text()).toContain('*[Figure]*');
	});
	it('stops promptly when cancelled', async () => {
		const ac = new AbortController();
		ac.abort();
		await expect(createPdfEngine('md').convert(await input('hyphenation.pdf'), {}, ctx(ac.signal))).rejects.toMatchObject({ code: 'cancelled' });
	});
});
