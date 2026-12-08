/**
 * PowerPoint → Markdown / Text through the app (production build, serve-build.mjs), in Chrome, Firefox and WebKit
 * (D23). Every made-up deck is converted in one batch and compared byte for byte with the engine's own output in Node
 * (tests/lib/pptx-node.ts) and with its `.expected.md`. Also: options end to end (speaker notes left out and
 * remembered, Include images as one folder per deck), OCR "Ask" → one-click "Read 2 slides with OCR", the old .ppt
 * format's message, and zero requests to other origins or non-GET requests throughout.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { addFiles, openBatch, probed, row, rows, settled, watchNetwork } from './helpers';
import { fixture } from './lib/cases';
import { pptxNode } from './lib/pptx-node';
import { imageInfo, unzip } from './lib/validate';

const DECKS = ['titles-lists', 'table-merged', 'images', 'notes', 'symbols', 'equations', 'emphasis-structure', 'picture-text', 'french', 'chart-hidden-footer', 'side-by-side'];
const deck = (n: string) => fixture(`pptx/public/${n}.pptx`);
const expected = (file: string) => readFileSync(join(fixture('pptx/public'), file), 'utf8');
const decode = (b: Uint8Array) => new TextDecoder('utf-8', { fatal: true }).decode(b);
const options = (page: Page, converter = 'PowerPoint to Markdown') => page.getByRole('group', { name: `${converter} options` });

async function convertAll(page: Page, files: string[]): Promise<Record<string, Uint8Array>> {
	await addFiles(page, files);
	await expect(rows(page)).toHaveCount(files.length);
	await probed(page);
	await page.getByRole('button', { name: 'Convert all' }).click();
	await settled(page, 240_000);
	const notDone = await rows(page).evaluateAll((rs) => rs.filter((r) => r.getAttribute('data-status') !== 'done').map((r) => (r as HTMLElement).innerText.replace(/\s+/g, ' ')));
	expect(notDone, 'rows that did not convert').toEqual([]);
	const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download all (.zip)' }).click()]);
	return unzip(new Uint8Array(readFileSync((await download.path())!)));
}

test.describe.configure({ mode: 'parallel' });

test('every made-up deck → Markdown (OCR "Ask"): equals the engine in Node and the expected file', async ({ page, context }) => {
	test.setTimeout(300_000);
	const network = watchNetwork(context);
	await openBatch(page, '/convert/pptx-to-markdown/');
	const zip = await convertAll(page, DECKS.map(deck));
	for (const n of DECKS) {
		const app = decode(zip[`${n}.md`]!);
		expect.soft(app, `${n}: the app equals the engine`).toBe((await pptxNode(`pptx/public/${n}.pptx`, { target: 'md' })).text);
		expect.soft(app, `${n}: the expected file`).toBe(expected(n === 'picture-text' ? 'picture-text.expected.md' : `${n}.expected.md`));
	}
	// "Ask": the picture of text is offered as a one-click OCR re-run, and nothing else is
	await expect(row(page, 'picture-text.pptx').getByRole('button', { name: 'Read 2 slides with OCR' })).toBeVisible();
	await expect(page.getByRole('button', { name: /with OCR/ })).toHaveCount(1);
	// the hidden slide is mentioned on its row
	await expect(row(page, 'chart-hidden-footer.pptx')).toContainText('1 hidden slide was left out');
	expect(network, 'no request to another origin, no non-GET request').toEqual([]);
});

test('→ Text: equals the engine and the expected files', async ({ page, context }) => {
	const network = watchNetwork(context);
	await openBatch(page, '/convert/pptx-to-txt/');
	const zip = await convertAll(page, ['titles-lists', 'notes', 'symbols'].map(deck));
	for (const n of ['titles-lists', 'notes', 'symbols']) expect.soft(decode(zip[`${n}.txt`]!), n).toBe(expected(`${n}.expected.txt`));
	expect(network).toEqual([]);
});

test('options: speaker notes left out (remembered), Include images → one folder per deck with real images', async ({ page, context }) => {
	const network = watchNetwork(context);
	await openBatch(page, '/convert/pptx-to-markdown/');
	const notes = () => options(page).getByLabel('Speaker notes', { exact: true });
	await expect(notes()).toHaveValue('include');
	await notes().selectOption({ label: 'Leave out' });
	await page.reload();
	await expect(page.locator('[data-ready]')).toBeAttached();
	await expect(notes(), 'the notes setting survives a reload').toHaveValue('omit');
	const toggle = options(page).getByRole('switch', { name: 'Include images' });
	await toggle.click();
	await expect(toggle).toHaveAttribute('aria-checked', 'true');
	const zip = await convertAll(page, [deck('notes'), deck('images'), deck('equations')]);
	expect(decode(zip['notes.md']!)).toBe(expected('notes.no-notes.md'));
	// an equation whose preview has no readable text is drawn as SVG from the preview
	expect(decode(zip['equations/equations.md']!)).toBe(expected('equations.images.md'));
	expect(decode(zip['equations/images/equation-1.svg']!)).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
	expect(decode(zip['images/images.md']!)).toBe(expected('images.images.md'));
	expect(imageInfo(zip['images/images/figure-1.png']!).format).toBe('png');
	// the JPEG is cropped on the slide (10 % off each side): exported as what the slide shows, a 512 × 480 PNG
	expect(imageInfo(zip['images/images/figure-2.png']!)).toMatchObject({ format: 'png', width: 512, height: 480 });
	expect(imageInfo(zip['images/images/figure-3.png']!)).toMatchObject({ format: 'png', width: 4, height: 2 });
	// back to the default for the other tests in this browser profile
	await notes().selectOption({ label: 'Include' });
	expect(network).toEqual([]);
});

test('"Ask": one-click OCR re-runs only that row with the self-hosted OCR; the saved setting stays "Ask"', async ({ page, context }) => {
	test.setTimeout(300_000);
	const network = watchNetwork(context);
	await openBatch(page, '/convert/pptx-to-markdown/');
	await addFiles(page, [deck('picture-text'), deck('titles-lists')]);
	await probed(page);
	await page.getByRole('button', { name: 'Convert all' }).click();
	await settled(page);
	const ask = row(page, 'picture-text.pptx').getByRole('button', { name: 'Read 2 slides with OCR' });
	await ask.click();
	await settled(page, 240_000);
	await expect(row(page, 'picture-text.pptx')).toHaveAttribute('data-status', 'done');
	await expect(ask).toHaveCount(0);
	const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download picture-text.pptx', exact: true }).click()]);
	expect(readFileSync((await dl.path())!, 'utf8')).toBe(expected('picture-text.ocr.md'));
	await expect(options(page).getByLabel('OCR', { exact: true })).toHaveValue('ask');
	expect(network).toEqual([]);
});

test('an old .ppt file says to save it as .pptx; no route page for .ppt', async ({ page, context, request }) => {
	const network = watchNetwork(context);
	await openBatch(page);
	await addFiles(page, [fixture('pptx/public/old-format.ppt')]);
	await probed(page);
	const r = row(page, 'old-format.ppt');
	await expect(r).toHaveAttribute('data-status', 'unsupported');
	await expect(r).toContainText('This is an old PowerPoint file (.ppt). Open it in PowerPoint, Keynote or LibreOffice, save it as .pptx, then add that file.');
	expect((await request.get('/convert/ppt-to-markdown/')).status()).toBe(404);
	expect(network).toEqual([]);
});
