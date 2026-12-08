/**
 * Real conversions on the production build (`vite preview`): each fixture goes through the real engine in a worker
 * and the downloaded result is checked. Also your own PDFs from fixtures/pdf/local/, when there are any.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { addFiles, openBatch, probed, row, settled, watchNetwork } from './helpers';
import { LOCAL_PDFS, localBatch, localPdfsPresent } from './lib/local-corpus';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const fixture = (p: string) => join(ROOT, 'fixtures', p);
/** Any of the readable failure sentences from @univerter/core's ERROR_MESSAGES. */
const READABLE = /isn't available yet\.|went wrong while converting|looks damaged|password-protected|can't be converted|ran out of memory|too large|took too long|stopped unexpectedly/;

/** Convert one file on a page and return the downloaded result's bytes. */
async function convertAndDownload(page: Page, file: string, target?: string): Promise<{ name: string; bytes: Buffer }> {
	const name = file.split('/').pop()!;
	await addFiles(page, [file]);
	await expect(row(page, name)).toBeVisible();
	if (target) await expect(page.getByLabel(`Convert ${name} to`)).toHaveValue(target);
	await probed(page);
	await page.getByRole('button', { name: 'Convert all' }).click();
	await settled(page);
	await expect(row(page, name)).toHaveAttribute('data-status', 'done');
	const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: `Download ${name}` }).click()]);
	return { name: download.suggestedFilename(), bytes: readFileSync((await download.path())!) };
}

test('CSV → JSON matches the golden output', async ({ page, context }) => {
	const foreign = watchNetwork(context);
	await openBatch(page, '/convert/csv-to-json/');
	const out = await convertAndDownload(page, fixture('data/public/people.csv'), 'data-to-json');
	expect(out.name).toBe('people.json');
	expect(out.bytes.toString('utf8')).toBe(readFileSync(fixture('data/public/expected/people.json'), 'utf8'));
	expect(foreign).toEqual([]);
});

test('Markdown → HTML renders headings, emphasis and lists', async ({ page, context }, info) => {
	const foreign = watchNetwork(context);
	const md = info.outputPath('notes.md');
	writeFileSync(md, '# Week 2\n\nSome *emphasis* and a list:\n\n- one\n- two\n');
	await openBatch(page, '/convert/markdown-to-html/');
	const out = await convertAndDownload(page, md, 'md-to-html');
	expect(out.name).toBe('notes.html');
	const html = out.bytes.toString('utf8');
	expect(html).toMatch(/<h1[^>]*>Week 2<\/h1>/);
	expect(html).toContain('<em>emphasis</em>');
	expect(html).toMatch(/<li>one<\/li>\s*<li>two<\/li>/);
	expect(foreign).toEqual([]);
});

test('PNG → JPG produces a real JPEG', async ({ page, context }) => {
	const foreign = watchNetwork(context);
	await openBatch(page);
	const out = await convertAndDownload(page, fixture('images/public/photo.png'), 'image-to-jpg');
	expect(out.name).toBe('photo.jpg');
	expect([...out.bytes.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
	expect(out.bytes.length).toBeGreaterThan(1000);
	expect(foreign).toEqual([]);
});

test('a damaged image says so before converting', async ({ page }) => {
	await openBatch(page);
	await addFiles(page, [fixture('images/public/damaged-truncated.png')]);
	const r = row(page, 'damaged-truncated.png');
	await probed(page);
	const status = await r.getAttribute('data-status');
	// The image engine's probe reads the header; a truncated body may only show up when decoding.
	if (status === 'unsupported') await expect(r).toContainText(/Damaged file|Can't convert this kind of file/);
	else {
		await page.getByRole('button', { name: 'Convert all' }).click();
		await settled(page);
		await expect(r).toHaveAttribute('data-status', 'failed');
		await expect(r).toContainText(READABLE);
	}
});

test('your local PDFs convert in one batch, OCR offers work, and Download all gives one zip of clean .md files', async ({ page, context }, info) => {
	test.skip(!localPdfsPresent(), 'no PDFs in fixtures/pdf/local/');
	test.setTimeout(120_000 + LOCAL_PDFS.length * 45_000);
	await localBatch(page, context, info);
});
