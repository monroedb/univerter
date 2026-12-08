/**
 * PDF → Markdown and PDF → Text through the app (production build, serve-build.mjs), in Chrome, Firefox and WebKit.
 *
 * Every public fixture (fixtures/pdf/public/*.pdf) is converted in one batch per mode and compared byte for byte with
 * the engine's own output in Node (tests/lib/pdf-node.ts: same convertPdf code), so any difference is the app's or
 * the browser's. Each result is also compared with the fixture's `.expected.md` and recorded:
 *   exact   = equals the ground truth
 *   engine  = equals the engine's Node output but not the ground truth (an engine gap, not an app bug)
 *   n/a     = no ground truth for that mode (equals the engine's Node output)
 * Ground truth is the default-options output, except the pictures-of-text fixtures (scanned-page, slide-screenshot,
 * table-screenshot, ocr-overlap), whose `.expected.md` is the OCR "always" output (fixtures/pdf/public/SOURCES.md).
 * Results go to test-results/pdf-matrix/<project>.jsonl; `node scripts/browser-matrix.mjs` renders them.
 *
 * Also: options end to end (flavour, page breaks, page range, Include images with credit lines), OCR Off / Ask /
 * Always (remembered, one-click re-run, offline after one online use), and robustness (password, damaged, empty,
 * cancel mid-conversion). Zero foreign or non-GET requests throughout: OCR assets come from our origin only.
 */
import { appendFileSync, copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { addFiles, openBatch, probed, row, rows, settled, watchNetwork } from './helpers';
import { fixture } from './lib/cases';
import { largePdf } from './lib/large';
import { nodeConvert } from './lib/pdf-node';
import { startServer, stopServer } from './lib/server';
import { imageInfo, unzip } from './lib/validate';

const PUB = fixture('pdf/public');
const NAMES = readdirSync(PUB)
	.filter((f) => f.endsWith('.pdf'))
	.map((f) => f.replace(/\.pdf$/, ''))
	.sort();
// Fixtures whose ground truth (.expected.md) is the OCR "always" output (the picture-of-text and text-less ones; text-less fixtures keep their
// OCR-off output in .off.md, D22).
const OCR_TRUTH = new Set(['scanned-page', 'slide-screenshot', 'table-screenshot', 'ocr-overlap', 'textless-slides', 'textless-document']);
const pdf = (name: string) => `pdf/public/${name}.pdf`;
const truth = (name: string): string | undefined => {
	try {
		return readFileSync(join(PUB, `${name}.expected.md`), 'utf8');
	} catch {
		return undefined;
	}
};
const decode = (b: Uint8Array) => new TextDecoder('utf-8', { fatal: true }).decode(b);
const options = (page: Page, converter = 'PDF to Markdown') => page.getByRole('group', { name: `${converter} options` });

type Outcome = 'exact' | 'engine' | 'n/a' | 'valid' | 'differs' | 'clear-error' | 'placeholder';
function record(name: string, mode: string, outcome: Outcome, detail = ''): void {
	const info = test.info();
	const dir = join(info.project.outputDir, 'pdf-matrix');
	mkdirSync(dir, { recursive: true });
	appendFileSync(join(dir, `${info.project.name}.jsonl`), JSON.stringify({ name, mode, outcome, detail }) + '\n');
}

/** Add files on a tool page, Convert all, wait; then Download all and return the zip's entries. */
async function convertAll(page: Page, files: string[], timeout = 300_000): Promise<Record<string, Uint8Array>> {
	await addFiles(page, files);
	await expect(rows(page)).toHaveCount(files.length);
	await probed(page);
	await page.getByRole('button', { name: 'Convert all' }).click();
	await settled(page, timeout);
	const notDone = await rows(page).evaluateAll((rs) => rs.filter((r) => r.getAttribute('data-status') !== 'done').map((r) => (r as HTMLElement).innerText.replace(/\s+/g, ' ')));
	expect(notDone, 'rows that did not convert').toEqual([]);
	const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download all (.zip)' }).click()]);
	return unzip(new Uint8Array(readFileSync((await download.path())!)));
}

/** Compare the app's Markdown/text for one fixture with the engine's Node output and the ground truth; record it. */
function judge(name: string, mode: string, app: string, node: string, groundTruth: string | undefined): void {
	expect.soft(app, `${name} (${mode}): the app's output equals the engine's own output`).toBe(node);
	if (app !== node) return record(name, mode, 'differs', 'app ≠ engine (Node)');
	if (groundTruth === undefined) return record(name, mode, 'n/a');
	record(name, mode, app === groundTruth ? 'exact' : 'engine', app === groundTruth ? '' : 'engine output ≠ .expected.md');
}

test.describe.configure({ mode: 'parallel' });

test.describe('every public PDF through the app', () => {
	test.setTimeout(600_000);

	test('→ Markdown, default options (OCR "Ask")', async ({ page, context }) => {
		const network = watchNetwork(context);
		await openBatch(page, '/convert/pdf-to-markdown/');
		const zip = await convertAll(page, NAMES.map((n) => fixture(pdf(n))));
		for (const n of NAMES) {
			const app = decode(zip[`${n}.md`]!);
			judge(n, 'md', app, (await nodeConvert(pdf(n), { target: 'md', ocr: 'ask' })).text, OCR_TRUTH.has(n) ? undefined : truth(n));
			// "Ask": pictures of text are offered as a one-click OCR re-run, and nothing else is.
			const button = row(page, `${n}.pdf`).getByRole('button', { name: /^Read \d+ (slides?|pages?) with OCR\b/ });
			if (OCR_TRUTH.has(n)) await expect.soft(button, `${n} offers OCR`).toBeVisible();
			else if (n !== 'table-dense') await expect.soft(button, `${n} offers no OCR`).toHaveCount(0);
		}
		expect(network).toEqual([]);
	});

	test('→ Markdown, OCR "Always for picture-of-text slides"', async ({ page, context, browserName }) => {
		const network = watchNetwork(context);
		const ocrAssets: string[] = [];
		context.on('request', (r) => r.url().includes('/engines/tesseract/') && ocrAssets.push(new URL(r.url()).pathname));
		await openBatch(page, '/convert/pdf-to-markdown/');
		await options(page).getByLabel('OCR', { exact: true }).selectOption({ label: 'Always for picture-of-text slides' });
		const zip = await convertAll(page, NAMES.map((n) => fixture(pdf(n))), 500_000);
		for (const n of NAMES) {
			const app = decode(zip[`${n}.md`]!);
			// OCR only ever fills pictures of text: every other fixture is byte-identical to OCR off (rule 1, D18).
			const reference = OCR_TRUTH.has(n) ? truth(n)! : (await nodeConvert(pdf(n), { target: 'md' })).text;
			expect.soft(app, `${n} (OCR always)`).toBe(reference);
			if (app !== reference) record(n, 'md-ocr', 'differs', OCR_TRUTH.has(n) ? 'app ≠ .expected.md (OCR output)' : 'OCR changed a fixture with no picture of text');
			else record(n, 'md-ocr', truth(n) === undefined ? 'n/a' : app === truth(n) ? 'exact' : 'engine');
		}
		// Tesseract's worker, core and language data come from our own origin (Chromium reports worker requests).
		if (browserName === 'chromium') {
			expect(ocrAssets.some((p) => p.includes('/engines/tesseract/lang/eng.traineddata'))).toBe(true);
			expect(ocrAssets.some((p) => /\/engines\/tesseract\/core\/tesseract-core/.test(p))).toBe(true);
		}
		expect(network).toEqual([]);
	});

	test('→ Text, default options', async ({ page, context }) => {
		const network = watchNetwork(context);
		await openBatch(page, '/convert/pdf-to-txt/');
		const zip = await convertAll(page, NAMES.map((n) => fixture(pdf(n))));
		for (const n of NAMES) judge(n, 'txt', decode(zip[`${n}.txt`]!), (await nodeConvert(pdf(n), { target: 'txt', ocr: 'ask' })).text, undefined);
		expect(network).toEqual([]);
	});

	test('→ Markdown with "Include images": one folder per PDF, every image reference resolves, unique names', async ({ page, context }, info) => {
		const network = watchNetwork(context);
		// A second, different-folder copy of credit-lines.pdf: same name, so its folder must become "credit-lines (1)".
		const dup = join(info.outputPath('copy'), 'credit-lines.pdf');
		mkdirSync(info.outputPath('copy'), { recursive: true });
		copyFileSync(fixture(pdf('credit-lines')), dup);
		await openBatch(page, '/convert/pdf-to-markdown/');
		const toggle = options(page).getByRole('switch', { name: 'Include images' });
		await toggle.click();
		await expect(toggle).toHaveAttribute('aria-checked', 'true');
		const zip = await convertAll(page, [...NAMES.map((n) => fixture(pdf(n))), dup]);
		const entries = Object.keys(zip).filter((e) => !e.endsWith('/'));
		expect(new Set(entries.map((e) => e.toLowerCase())).size, 'entry names are unique').toBe(entries.length);

		let images = 0;
		for (const n of [...NAMES, 'credit-lines (1)']) {
			const base = n.replace(/ \(1\)$/, '');
			// Several outputs → "<name>/<name>.md" + "<name>/images/…"; a PDF without pictures → just "<name>.md".
			const folder = entries.some((e) => e.startsWith(`${n}/`)) ? `${n}/` : '';
			const md = decode(zip[`${folder}${base}.md`]!);
			const refs = [...md.matchAll(/!\[[^\]]*\]\((images\/[^)]+)\)/g)].map((m) => m[1]!);
			for (const ref of refs) {
				const bytes = zip[`${folder}${ref}`];
				expect.soft(bytes, `${n}: ${ref} is in the zip`).toBeDefined();
				if (!bytes) continue;
				const im = imageInfo(bytes);
				expect.soft(ref.endsWith('.png') ? im.format === 'png' : im.format === 'jpg', `${n}: ${ref} signature`).toBe(true);
				expect.soft(im.width * im.height).toBeGreaterThan(0);
				images++;
			}
			// Every image file in the folder is referenced by the Markdown (no orphans).
			const files = entries.filter((e) => folder && e.startsWith(`${folder}images/`)).map((e) => e.slice(folder.length));
			expect.soft(files.sort(), `${n}: images in the zip = images referenced`).toEqual([...new Set(refs)].sort());
			if (n.endsWith('(1)')) continue;
			// Text: the engine's Node output with a canvas (vector figures and unread equations rendered), or, where the
			// browser can't render in a worker, without one (placeholders stay). Never an error.
			// Photos (many colours) become JPEG through OffscreenCanvas in the browser; Node always writes PNG (engine
			// design, docs/pdf-md-engine.md "Images"). Compare with the extension normalised.
			const rendered = (await nodeConvert(pdf(n), { target: 'md', ocr: 'ask', images: true })).text;
			const jpgs = refs.filter((r) => r.endsWith('.jpg')).length;
			if (md.replace(/(\]\(images\/[^)]+)\.jpg\)/g, '$1.png)') === rendered) record(n, 'md-images', 'n/a', `${refs.length} image(s)${jpgs ? `, ${jpgs} as JPEG` : ''}`);
			else {
				expect.soft(md.replace(/(\]\(images\/[^)]+)\.jpg\)/g, '$1.png)'), `${n} (images on)`).toBe(rendered);
				record(n, 'md-images', 'differs', 'app ≠ engine (Node, canvas)');
			}
		}
		console.log(`${test.info().project.name}: ${images} images referenced and present`);
		expect(network).toEqual([]);
	});
});

test.describe('options', () => {
	test('flavour CommonMark, page breaks "---" and a page range match the engine', async ({ page, context }) => {
		const network = watchNetwork(context);
		await openBatch(page, '/convert/pdf-to-markdown/');
		const form = options(page);
		await form.getByLabel('Markdown flavour').selectOption({ label: 'CommonMark' });
		await form.getByLabel('Page breaks').selectOption({ label: 'Horizontal rule (---)' });
		let zip = await convertAll(page, [fixture(pdf('running-header-footer')), fixture(pdf('table-and-lists'))]);
		for (const n of ['running-header-footer', 'table-and-lists']) {
			expect(decode(zip[`${n}.md`]!), n).toBe((await nodeConvert(pdf(n), { target: 'md', ocr: 'ask', flavor: 'commonmark', pageBreaks: 'hr' })).text);
		}
		expect(decode(zip['running-header-footer.md']!).match(/^---$/gm)).toHaveLength(2); // between 3 pages
		expect(decode(zip['table-and-lists.md']!)).not.toMatch(/^\|.*\|$/m); // CommonMark: no GFM table
		record('running-header-footer', 'commonmark + page breaks', 'n/a');

		// A page range (the option applies to every PDF row that hasn't started).
		await page.getByRole('button', { name: 'Clear queue' }).click();
		await form.getByLabel('Pages').fill('2-3');
		await form.getByLabel('Pages').blur();
		zip = await convertAll(page, [fixture(pdf('running-header-footer'))]);
		const ranged = decode(zip['running-header-footer.md']!);
		expect(ranged).toBe((await nodeConvert(pdf('running-header-footer'), { target: 'md', ocr: 'ask', flavor: 'commonmark', pageBreaks: 'hr', pages: '2-3' })).text);
		expect(ranged).not.toContain('Staffing'); // page 1 left out
		record('running-header-footer', 'pages 2-3', 'n/a');
		expect(network).toEqual([]);
	});

	test('a page range outside the PDF fails with a clear message; a malformed one is flagged on the field', async ({ page }) => {
		await openBatch(page, '/convert/pdf-to-markdown/');
		const field = options(page).getByLabel('Pages');
		// While typing, a malformed range is flagged on the field; on leaving it, the last valid value comes back, so it
		// can never reach a conversion.
		await field.fill('abc');
		await expect(field).toHaveAttribute('aria-invalid', 'true');
		await expect(options(page)).toContainText('Pages has an invalid format.');
		await field.blur();
		await expect(field).toHaveValue('');
		await field.fill('9-12');
		await field.blur();
		await expect(field).not.toHaveAttribute('aria-invalid', 'true');
		await addFiles(page, [fixture(pdf('running-header-footer'))]);
		await probed(page);
		await page.getByRole('button', { name: 'Convert all' }).click();
		await settled(page);
		const r = row(page, 'running-header-footer.pdf');
		await expect(r).toHaveAttribute('data-status', 'failed');
		await expect(r).toContainText(/page range "9-12" has no pages in this 3-page PDF/i);
		record('running-header-footer', 'pages 9-12', 'clear-error', (await r.locator('.c-status').innerText()).replace(/\s+/g, ' '));
	});

	test('credit lines: next to their pictures with images on, left out with images off (D20)', async ({ page }) => {
		await openBatch(page, '/convert/pdf-to-markdown/');
		const off = decode((await convertAll(page, [fixture(pdf('credit-lines'))]))['credit-lines.md']!);
		expect(off).toBe(truth('credit-lines'));
		expect(off).not.toContain('Image: [https://example.com/about]');
		expect(off).toContain('Source: Statistics Canada, 2023');
		await page.getByRole('button', { name: 'Clear queue' }).click();
		await options(page).getByRole('switch', { name: 'Include images' }).click();
		const zip = await convertAll(page, [fixture(pdf('credit-lines'))]);
		const on = decode(zip['credit-lines/credit-lines.md']!);
		expect(on).toMatch(/!\[Figure 1\]\(images\/figure-1\.(png|jpg)\)\n\nImage: \[https:\/\/example\.com\/about\]/);
		expect(on).toContain('Source: Statistics Canada, 2023');
		expect(Object.keys(zip).filter((e) => e.startsWith('credit-lines/images/'))).toHaveLength(4);
	});
});

test.describe('rendered regions ("Include images", D18)', () => {
	test('a vector chart and an equation the engine can\'t read become rendered PNGs (or stay placeholders, never an error)', async ({ page, context }, info) => {
		const network = watchNetwork(context);
		// Synthetic PDFs from the engine's own test helpers: a chart drawn only with vector paths and glyphs, and a
		// built-up equation the engine can't linearise. Generated at test time.
		const { synthPdf, vectorChartOps, unreadEquationOps } = await import('../../../packages/engines/pdf-md/src/test-helpers.ts');
		const dir = info.outputPath('vector');
		mkdirSync(dir, { recursive: true });
		const files = { 'vector-chart': synthPdf([{ ops: vectorChartOps() }]), 'unread-equation': synthPdf([{ ops: unreadEquationOps() }]) };
		for (const [n, bytes] of Object.entries(files)) writeFileSync(join(dir, `${n}.pdf`), bytes);
		await openBatch(page, '/convert/pdf-to-markdown/');
		await options(page).getByRole('switch', { name: 'Include images' }).click();
		const zip = await convertAll(page, Object.keys(files).map((n) => join(dir, `${n}.pdf`)));
		for (const [n, kind] of [['vector-chart', 'figure'], ['unread-equation', 'equation']] as const) {
			const folder = Object.keys(zip).some((e) => e.startsWith(`${n}/`)) ? `${n}/` : '';
			const md = decode(zip[`${folder}${n}.md`]!);
			const ref = md.match(new RegExp(`\\(images/(${kind}-1\\.png)\\)`));
			if (ref) {
				const im = imageInfo(zip[`${folder}images/${ref[1]}`]!);
				expect(im.format).toBe('png');
				expect(im.width).toBeGreaterThan(kind === 'figure' ? 900 : 50);
				record(n, 'md-images (rendered region)', 'valid', `rendered ${im.width}×${im.height} PNG`);
			} else {
				expect(md, `${n}: placeholder kept when the browser can't render`).toMatch(kind === 'figure' ? /\*\[Figure\]\*/ : /\*\[Equation\]\*/);
				record(n, 'md-images (rendered region)', 'placeholder', 'not rendered in this browser');
			}
		}
		expect(network).toEqual([]);
	});
});

test.describe('OCR (D15)', () => {
	test('the OCR setting is remembered across reloads', async ({ page }) => {
		await openBatch(page, '/convert/pdf-to-markdown/');
		const ocr = () => options(page).getByLabel('OCR', { exact: true });
		await expect(ocr()).toHaveValue('ask');
		for (const [label, value] of [['Off', 'off'], ['Always for picture-of-text slides', 'always'], ['Ask', 'ask']] as const) {
			await ocr().selectOption({ label });
			await page.reload();
			await expect(page.locator('[data-ready]')).toBeAttached();
			await expect(ocr(), `${label} survives a reload`).toHaveValue(value);
		}
		// The same default applies to PDF → Text's own setting independently.
		await page.goto('/convert/pdf-to-txt/');
		await expect(options(page, 'PDF to Text').getByLabel('OCR', { exact: true })).toHaveValue('ask');
	});

	test('"Ask": one-click OCR re-runs only that row and gives the OCR output; the saved setting stays "Ask"', async ({ page, context }) => {
		test.setTimeout(300_000);
		const network = watchNetwork(context);
		await openBatch(page, '/convert/pdf-to-markdown/');
		const names = ['slide-screenshot', 'table-screenshot', 'scanned-page', 'two-columns'];
		await addFiles(page, names.map((n) => fixture(pdf(n))));
		await probed(page);
		await page.getByRole('button', { name: 'Convert all' }).click();
		await settled(page);
		const ask = (n: string) => row(page, `${n}.pdf`).getByRole('button', { name: /^Read \d+ (slides?|pages?) with OCR\b/ });
		await expect(ask('slide-screenshot')).toContainText('Read 1 slide with OCR');
		await expect(ask('table-screenshot')).toBeVisible();
		await expect(ask('scanned-page')).toContainText('Read 1 page with OCR');
		await expect(ask('two-columns')).toHaveCount(0);

		await ask('slide-screenshot').click();
		await expect(row(page, 'slide-screenshot.pdf')).toHaveAttribute('data-status', /converting|queued|probing|done/);
		await settled(page, 240_000);
		await expect(row(page, 'slide-screenshot.pdf')).toHaveAttribute('data-status', 'done');
		await expect(ask('slide-screenshot')).toHaveCount(0);
		// Only that row ran again: the others still offer their OCR re-run.
		await expect(ask('table-screenshot')).toBeVisible();
		await expect(ask('scanned-page')).toBeVisible();
		const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download slide-screenshot.pdf', exact: true }).click()]);
		const md = readFileSync((await dl.path())!, 'utf8');
		expect(md).toBe(truth('slide-screenshot'));
		record('slide-screenshot', 'ask → one-click OCR', md === truth('slide-screenshot') ? 'exact' : 'differs');
		await expect(options(page).getByLabel('OCR', { exact: true })).toHaveValue('ask');
		expect(network).toEqual([]);
	});

	test('"Off": no OCR offer, pictures stay placeholders', async ({ page }) => {
		await openBatch(page, '/convert/pdf-to-markdown/');
		await options(page).getByLabel('OCR', { exact: true }).selectOption({ label: 'Off' });
		const zip = await convertAll(page, ['slide-screenshot', 'scanned-page'].map((n) => fixture(pdf(n))));
		await expect(page.getByRole('button', { name: /with OCR/ })).toHaveCount(0);
		for (const n of ['slide-screenshot', 'scanned-page']) expect(decode(zip[`${n}.md`]!)).toBe((await nodeConvert(pdf(n), { target: 'md' })).text);
	});

	test('OCR works offline after one online use', async ({ browser }, info) => {
		test.setTimeout(300_000);
		const port = 4440 + info.parallelIndex;
		const base = `http://localhost:${port}`;
		let server = await startServer(port);
		const context = await browser.newContext({ baseURL: base, acceptDownloads: true });
		const network = watchNetwork(context, base);
		const page = await context.newPage();
		const ocrOnce = async () => {
			await page.goto('/convert/pdf-to-markdown/');
			await expect(page.locator('[data-ready]')).toBeAttached();
			await options(page).getByLabel('OCR', { exact: true }).selectOption({ label: 'Always for picture-of-text slides' });
			return decode((await convertAll(page, [fixture(pdf('scanned-page'))]))['scanned-page.md']!);
		};
		try {
			await openBatch(page);
			await page.waitForFunction(async () => {
				await navigator.serviceWorker.ready;
				return !!navigator.serviceWorker.controller;
			});
			expect(await ocrOnce(), 'online').toBe(truth('scanned-page'));
			await context.setOffline(true);
			await stopServer(server);
			await page.reload();
			const offline = await ocrOnce();
			expect(offline, 'offline, after one online use').toBe(truth('scanned-page'));
			record('scanned-page', 'OCR offline', 'exact');
			expect(network).toEqual([]);
		} finally {
			await context.close();
			await stopServer(server);
		}
	});
});

test.describe('robustness', () => {
	test('an empty (0-byte) PDF says so on its row', async ({ page }, info) => {
		const empty = info.outputPath('empty.pdf');
		mkdirSync(info.outputPath(), { recursive: true });
		writeFileSync(empty, '');
		await openBatch(page, '/convert/pdf-to-markdown/');
		await addFiles(page, [empty]);
		await probed(page);
		const r = row(page, 'empty.pdf');
		if ((await r.getAttribute('data-status')) === 'queued') {
			await page.getByRole('button', { name: 'Convert all' }).click();
			await settled(page);
		}
		await expect(r).toHaveAttribute('data-status', /^(failed|unsupported)$/);
		await expect(r).toContainText(/empty/i);
		record('empty (0 bytes)', 'md', 'clear-error', (await r.locator('.c-status').innerText()).replace(/\s+/g, ' '));
	});

	test('cancelling a long PDF mid-conversion cancels only that row; the next file converts', async ({ page }) => {
		test.setTimeout(300_000);
		const big = largePdf(1000);
		await openBatch(page, '/convert/pdf-to-markdown/');
		await addFiles(page, [big, fixture(pdf('two-columns-positioned'))]);
		await page.getByLabel('Files at once').selectOption('1');
		await probed(page);
		await page.getByRole('button', { name: 'Convert all' }).click();
		const r = row(page, 'document-1000p.pdf');
		await expect(r).toHaveAttribute('data-status', 'converting');
		await expect(r.locator('.pct')).toHaveText(/\d+%/); // genuinely under way
		await page.getByRole('button', { name: 'Cancel document-1000p.pdf', exact: true }).click();
		await expect(r).toHaveAttribute('data-status', 'cancelled', { timeout: 30_000 });
		await settled(page);
		await expect(row(page, 'two-columns-positioned.pdf')).toHaveAttribute('data-status', 'done');
		// The worker is usable again: retrying the cancelled file starts it afresh.
		await page.getByRole('button', { name: 'Retry document-1000p.pdf', exact: true }).click();
		await expect(r).toHaveAttribute('data-status', 'converting');
		await page.getByRole('button', { name: 'Cancel document-1000p.pdf', exact: true }).click();
		await expect(r).toHaveAttribute('data-status', 'cancelled', { timeout: 30_000 });
		record('1000-page PDF', 'cancel', 'clear-error', 'cancelled; next file converted; retry starts again');
	});
});
