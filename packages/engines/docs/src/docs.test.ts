/// <reference types="node" />
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ConversionError, isConversionError, Registry, resolveOptions } from '@univerter/core';
import { describe, expect, it } from 'vitest';
import { htmlToMarkdown } from './html-to-md.ts';
import { createDocsEngine, type DocsConversion } from './engine.ts';
import { documentTitle, markdownToHtmlFragment, safeUrl, sanitizeRawHtml, slugify } from './md-to-html.ts';
import { buildLayout, decodeEntities, imageHrefs, lexMarkdown } from './pdf-layout.ts';
import { fitScale, MAX_PIXELS, pageFileName } from './pdf-to-image.ts';
import { specs } from './specs.ts';
import { inputFrom, testContext, texts } from './test-helpers.ts';

const FIXTURES = join(import.meta.dirname, '../../../../fixtures/docs');
const pub = (name: string) => readFileSync(join(FIXTURES, 'public', name));
const expected = (name: string) => readFileSync(join(FIXTURES, 'public/expected', name), 'utf8');

function options(kind: DocsConversion, input: Record<string, unknown> = {}) {
	return resolveOptions(specs.find((s) => s.id === kind)!.options, input).values;
}

async function convert(name: string, kind: DocsConversion, opts: Record<string, unknown> = {}, bytes?: Uint8Array | string) {
	const { ctx, progress } = testContext();
	const out = await createDocsEngine(kind).convert(inputFrom(name, bytes ?? pub(name)), options(kind, opts), ctx);
	return { out, files: await texts(out), progress };
}

async function failure(name: string, kind: DocsConversion, bytes?: Uint8Array | string): Promise<ConversionError> {
	try {
		await convert(name, kind, {}, bytes);
	} catch (e) {
		if (isConversionError(e)) return e as ConversionError;
		throw e;
	}
	throw new Error('expected a failure');
}

describe('specs', () => {
	it('register cleanly, keep their ids and lazy loaders', () => {
		const registry = new Registry(specs);
		expect(specs.map((s) => s.id)).toEqual(['docx-to-md', 'html-to-md', 'md-to-html', 'md-to-pdf', 'pdf-to-png', 'pdf-to-jpg']);
		expect(registry.get('md-to-pdf')).toBeDefined();
		for (const s of specs) expect(s.runsOn ?? 'worker').toBe('worker');
	});
});

describe('golden outputs (fixtures/docs/public/expected)', () => {
	const cases: [string, DocsConversion, Record<string, unknown>, string][] = [
		['page.html', 'html-to-md', {}, 'page.md'],
		['page.html', 'html-to-md', { flavor: 'commonmark' }, 'page.commonmark.md'],
		['legacy-windows1252.html', 'html-to-md', {}, 'legacy-windows1252.md'],
		['report.docx', 'docx-to-md', { images: true }, 'report.md'],
		['report.docx', 'docx-to-md', { flavor: 'commonmark' }, 'report.commonmark.md'],
		['sample.md', 'md-to-html', { standalone: false }, 'sample.fragment.html'],
		['sample.md', 'md-to-html', { standalone: true }, 'sample.html']
	];
	for (const [src, kind, opts, exp] of cases) {
		it(`${src} → ${exp}`, async () => {
			const { out, files } = await convert(src, kind, opts);
			expect(files[out[0]!.path]).toBe(expected(exp));
		});
	}
});

describe('DOCX → Markdown', () => {
	it('writes images as extra outputs and references them relatively', async () => {
		const { out } = await convert('report.docx', 'docx-to-md', { images: true });
		expect(out.map((o) => [o.path, o.type])).toEqual([
			['report.md', 'text/markdown'],
			['images/image-1.png', 'image/png']
		]);
		expect(out[0]!.primary).toBe(true);
		expect(new Uint8Array(await out[1]!.blob.arrayBuffer())).toEqual(new Uint8Array(pub('badge.png')));
	});

	it('without "Include images" gives one file and keeps the alt text', async () => {
		const { out, files } = await convert('report.docx', 'docx-to-md');
		expect(out).toHaveLength(1);
		expect(files['report.md']).toContain('*[Univerter badge]*');
		expect(files['report.md']).not.toContain('images/');
	});

	it('converts headings, lists, tables, links and emphasis', async () => {
		const md = (await convert('report.docx', 'docx-to-md')).files['report.md']!;
		expect(md).toMatch(/^# Quarterly report$/m);
		expect(md).toMatch(/^### Figures$/m);
		expect(md).toContain('***bold italic***');
		expect(md).toContain('[link to the source](https://example.com/report)');
		expect(md).toMatch(/^ {2}- Europe led the growth$/m);
		expect(md).toMatch(/^ {3}1\. Backend$/m);
		expect(md).toContain('| Region | Q1  | Q2  |');
	});

	it('explains non-DOCX, encrypted and damaged files', async () => {
		expect((await failure('a.docx', 'docx-to-md', 'hello')).code).toBe('unsupported-input');
		expect((await failure('a.docx', 'docx-to-md', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3]))).code).toBe('password-protected');
		expect((await failure('a.docx', 'docx-to-md', new Uint8Array(pub('report.docx')).slice(0, 3000))).code).toBe('corrupt-input');
		expect((await failure('a.docx', 'docx-to-md', '')).code).toBe('empty-input');
	});
});

describe('HTML → Markdown (untrusted input)', () => {
	it('drops scripts, styles, frames, forms, hidden content and event handlers', async () => {
		const md = (await convert('page.html', 'html-to-md')).files['page.md']!;
		for (const bad of ['alert', 'tracker', 'evil.example', 'Hidden text', 'onclick', 'onerror', 'javascript:', 'Search', 'font-family']) {
			expect(md).not.toContain(bad);
		}
	});

	it('uses <main> when the page has one (navigation and footer left out)', () => {
		const md = htmlToMarkdown('<nav>Menu</nav><main><h1>Title</h1><p>Body</p></main><footer>Foot</footer>', 'gfm');
		expect(md).toBe('# Title\n\nBody\n');
	});

	it('keeps tables, task lists, code languages, sup/sub and strikethrough (GFM)', () => {
		const md = htmlToMarkdown(
			'<table><tr><th>a</th><th>b</th></tr><tr><td>1</td><td>2</td></tr></table><ul><li><input type="checkbox" checked>done</li></ul><pre><code class="language-rust">fn x() {}</code></pre><p>x<sup>2</sup> H<sub>2</sub>O <s>old</s></p>',
			'gfm'
		);
		expect(md).toContain('| a   | b   |\n| --- | --- |\n| 1   | 2   |');
		expect(md).toContain('- [x] done');
		expect(md).toContain('```rust\nfn x() {}\n```');
		expect(md).toContain('x<sup>2</sup> H<sub>2</sub>O ~~old~~');
	});

	it('strips attributes from tables kept as HTML (CommonMark)', () => {
		const md = htmlToMarkdown('<table onclick="x()" style="color:red"><tr><td onmouseover="y()" colspan="2">a</td></tr></table>', 'commonmark');
		expect(md).toBe('<table><tbody><tr><td colspan="2">a</td></tr></tbody></table>\n');
	});

	it('rejects pages with no text', async () => {
		expect((await failure('a.html', 'html-to-md', '<script>x()</script>')).code).toBe('empty-input');
		expect((await failure('a.html', 'html-to-md', '')).code).toBe('empty-input');
	});
});

describe('Markdown → HTML (safe output)', () => {
	it('escapes dangerous raw HTML but keeps harmless formatting tags without attributes', () => {
		expect(sanitizeRawHtml('<script>alert(1)</script>')).toBe('&lt;script&gt;alert(1)&lt;/script&gt;');
		expect(sanitizeRawHtml('<sup onclick="x()">2</sup>')).toBe('<sup>2</sup>');
		expect(sanitizeRawHtml('<details open><summary>More</summary>text</details>')).toBe('<details><summary>More</summary>text</details>');
		expect(sanitizeRawHtml('<img src=x onerror=alert(1)>')).toBe('&lt;img src=x onerror=alert(1)&gt;');
		expect(sanitizeRawHtml('<a href="javascript:alert(1)">x</a>')).toBe('&lt;a href="javascript:alert(1)"&gt;x&lt;/a&gt;');
		expect(sanitizeRawHtml('a <!-- hidden --> b <scr<b>ipt>')).toBe('a  b &lt;scr<b>ipt&gt;');
		expect(sanitizeRawHtml('<svg><script>x</script></svg><iframe src=//e>')).not.toMatch(/<(svg|script|iframe)/);
	});

	it('never emits a script, event handler or dangerous URL from hostile Markdown', () => {
		const hostile = [
			'<script>x</script>',
			'<img src=x onerror=alert(1)>',
			'[a](javascript:alert(1))',
			'[a](JaVaScRiPt:alert(1))',
			'[a]( javascript:alert(1))',
			'[a](vbscript:x)',
			'[a](data:text/html;base64,PHNjcmlwdD4=)',
			'![a](javascript:alert(1))',
			'![a](data:image/svg+xml;base64,PHN2Zz4=)',
			'<a href="javascript:x">y</a>',
			'<div onmouseover="x">y</div>',
			'<iframe src="https://evil"></iframe>',
			'<style>body{display:none}</style>',
			'[x](<javascript:alert(1)>)',
			'<IMG SRC="jav&#x09;ascript:alert(1);">'
		].join('\n\n');
		const html = markdownToHtmlFragment(hostile, 'gfm');
		expect(html).not.toMatch(/<(script|iframe|style|svg|img[^>]*onerror)/i);
		// Inside real tags (escaped text like "&lt;img onerror=…&gt;" is harmless and expected):
		expect(html).not.toMatch(/<[a-z][^>]*\son\w+=/i);
		expect(html).not.toMatch(/<[a-z][^>]*(href|src)="\s*(javascript|vbscript|data:text)/i);
		expect(html).not.toMatch(/(href|src)="data:image\/svg/i);
	});

	it('the standalone page has a strict CSP, a title and print/dark styles', async () => {
		const page = (await convert('sample.md', 'md-to-html')).files['sample.html']!;
		expect(page).toContain(`content="default-src 'none';`);
		expect(page).not.toContain('script-src');
		expect(page).toContain('<title>Univerter sample document</title>');
		expect(page).toContain('@media print');
		expect(page).toContain('prefers-color-scheme:dark');
	});

	it('CommonMark mode has no GFM tables or strikethrough', () => {
		const html = markdownToHtmlFragment('| a |\n|---|\n| b |\n\n~~x~~', 'commonmark');
		expect(html).not.toContain('<table>');
		expect(html).not.toContain('<del>');
	});

	it('helpers', () => {
		expect(slugify('Hello, World! Ça va?')).toBe('hello-world-ça-va');
		expect(documentTitle('intro\n\n## Second\n# First')).toBe('Second');
		expect(safeUrl('https://x.y/z', 'link')).toBe('https://x.y/z');
		expect(safeUrl('mailto:a@b.c', 'link')).toBe('mailto:a@b.c');
		expect(safeUrl('mailto:a@b.c', 'image')).toBeNull();
		expect(safeUrl('java\tscript:alert(1)', 'link')).toBeNull();
		expect(safeUrl('../img/a.png', 'image')).toBe('../img/a.png');
	});
});

describe('Markdown → PDF layout (pure part)', () => {
	const tokens = lexMarkdown(pub('sample.md').toString('utf8'));
	const layout = buildLayout(tokens, { paper: 'a4', typeface: 'serif', title: 'T' });

	it('maps headings, lists, tables, code and quotes to pdfmake nodes', () => {
		const content = layout.doc['content'] as { style?: string; id?: string; ul?: unknown[]; ol?: unknown[]; table?: { headerRows?: number; body: unknown[][] } }[];
		expect(content[0]).toMatchObject({ style: 'h1', id: 'univerter-sample-document', headlineLevel: 1 });
		expect(content.some((c) => c.ul)).toBe(true);
		expect(content.some((c) => c.ol)).toBe(true);
		const table = content.find((c) => c.table?.headerRows === 1)!;
		expect(table.table!.body).toHaveLength(4);
		expect(content.filter((c) => c.style === 'h2').map((c) => c.id)).toEqual(['lists', 'table', 'code-blocks', 'image-and-raw-html', 'other-scripts']);
		expect(layout.doc['pageSize']).toBe('A4');
	});

	it('splits text by Unicode subset so every run has a font with its glyphs', () => {
		const subsets = new Set(layout.fonts.map((f) => f.subset));
		for (const s of ['latin', 'latin-ext', 'greek', 'cyrillic', 'vietnamese']) expect(subsets).toContain(s);
		expect(layout.fonts.some((f) => f.family === 'mono')).toBe(true);
		expect(layout.fonts.some((f) => f.style === '700-normal')).toBe(true);
		expect(layout.missingGlyphs).toBe(0);
	});

	it('counts characters no bundled font covers (CJK, emoji)', () => {
		expect(buildLayout(lexMarkdown('中文 😀'), { paper: 'letter', typeface: 'sans', title: 'x' }).missingGlyphs).toBe(3);
	});

	it('internal links point at heading destinations; unsafe links are dropped', () => {
		const l = buildLayout(lexMarkdown('# Top\n\n[up](#top) [bad](javascript:x) [ok](https://a.b)'), { paper: 'a4', typeface: 'sans', title: 'x' });
		const runs = (l.doc['content'] as { text: { text: string; linkToDestination?: string; link?: string }[] }[])[1]!.text;
		expect(runs.find((r) => r.text === 'up')).toMatchObject({ linkToDestination: 'top' });
		expect(runs.find((r) => r.text === 'bad')).not.toHaveProperty('link');
		expect(runs.find((r) => r.text === 'ok')).toMatchObject({ link: 'https://a.b' });
	});

	it('collects image hrefs and uses a placeholder when an image is not available', () => {
		expect(imageHrefs(tokens)).toHaveLength(1);
		const l = buildLayout(lexMarkdown('![Logo](https://remote/logo.png)'), { paper: 'a4', typeface: 'serif', title: 'x' });
		expect(JSON.stringify(l.doc['content'])).toContain('[Logo]');
	});

	it('decodes HTML entities', () => {
		expect(decodeEntities('a &amp; b &lt; &#x41; &#66; &copy; &bogus;')).toBe('a & b < A B © &bogus;');
	});
});

describe('PDF → images (pure helpers)', () => {
	it('names pages with zero padding', () => {
		expect(pageFileName('Deck.pdf', 7, 40, 'png')).toBe('Deck-page-007.png');
		expect(pageFileName('Deck.pdf', 7, 1200, 'jpg')).toBe('Deck-page-0007.jpg');
	});

	it('caps the canvas size for huge pages', () => {
		expect(fitScale(595, 842, 150)).toEqual({ scale: 150 / 72, reduced: false });
		const huge = fitScale(14400, 14400, 300); // a 200-inch square page
		expect(huge.reduced).toBe(true);
		expect(14400 * huge.scale * 14400 * huge.scale).toBeLessThanOrEqual(MAX_PIXELS * 1.0001);
	});
});

describe('cancel', () => {
	it('every converter stops before starting when already aborted', async () => {
		const ac = new AbortController();
		ac.abort();
		for (const [kind, name] of [['md-to-html', 'sample.md'], ['html-to-md', 'page.html'], ['docx-to-md', 'report.docx']] as const) {
			const { ctx } = testContext(ac.signal);
			await expect(createDocsEngine(kind).convert(inputFrom(name, pub(name)), options(kind), ctx)).rejects.toMatchObject({ code: 'cancelled' });
		}
	});
});

// Your own files: drop them in fixtures/docs/local/ (gitignored). .docx/.html/.md are converted in Node here;
// PDFs are covered by the browser tests. The test only checks that each converts or fails with a readable error.
describe('local fixtures (fixtures/docs/local)', () => {
	const dir = join(FIXTURES, 'local');
	const files = existsSync(dir) ? readdirSync(dir).filter((f) => /\.(docx|html?|md|markdown)$/i.test(f)) : [];
	it.skipIf(files.length > 0)('none present (skipped)', () => {});
	for (const file of files) {
		const kinds: DocsConversion[] = /\.docx$/i.test(file) ? ['docx-to-md'] : /\.html?$/i.test(file) ? ['html-to-md'] : ['md-to-html'];
		for (const kind of kinds) {
			it(`${file} → ${kind}`, async () => {
				try {
					const { out } = await convert(file, kind, { images: true }, readFileSync(join(dir, file)));
					expect(out[0]!.blob.size).toBeGreaterThan(0);
				} catch (e) {
					expect(isConversionError(e) && (e as ConversionError).code !== 'internal').toBe(true);
				}
			}, 120_000);
		}
	}
});
