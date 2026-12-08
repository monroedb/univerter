/**
 * OCR start-up can't freeze a file (a batch stall in Firefox under load). tesseract.js 7 swallows a
 * failed language-data download, so before the fix the row sat at "91% Loading OCR" forever. Now start-up is tried
 * twice and a second failure finishes the file without OCR, saying so; PDF and PowerPoint share that OCR start-up. The
 * service worker is blocked so the network failure can be simulated reliably in every browser.
 */
import { expect, test } from '@playwright/test';
import { addFiles, openBatch, probed, row } from './helpers';
import { fixture } from './lib/cases';

test.use({ serviceWorkers: 'block' });

test('a failed OCR download finishes the file with a note instead of hanging at "Loading OCR"', async ({ page, context }) => {
	let langRequests = 0;
	await context.route('**/engines/tesseract/lang/**', (r) => {
		langRequests++;
		return r.abort('failed');
	});
	await openBatch(page, '/convert/pdf-to-markdown/');
	await page.getByRole('group', { name: 'PDF to Markdown options' }).getByLabel('OCR', { exact: true }).selectOption({ label: 'Always for picture-of-text slides' });
	await addFiles(page, [fixture('pdf/public/slide-screenshot.pdf')]);
	await probed(page);
	await page.getByRole('button', { name: 'Convert all' }).click();
	const r = row(page, 'slide-screenshot.pdf');
	await expect(r).toHaveAttribute('data-status', 'done', { timeout: 30_000 });
	await expect(r).toContainText('OCR could not start, so pictures of text were not read');
	expect(langRequests, 'start-up was retried once').toBeGreaterThanOrEqual(2);
});

test('the same for a PowerPoint deck: a failed OCR download finishes it with a note', async ({ page, context }) => {
	let langRequests = 0;
	await context.route('**/engines/tesseract/lang/**', (r) => {
		langRequests++;
		return r.abort('failed');
	});
	await openBatch(page, '/convert/pptx-to-markdown/');
	await page.getByRole('group', { name: 'PowerPoint to Markdown options' }).getByLabel('OCR', { exact: true }).selectOption({ label: 'Always for picture-of-text slides' });
	await addFiles(page, [fixture('pptx/public/picture-text.pptx')]);
	await probed(page);
	await page.getByRole('button', { name: 'Convert all' }).click();
	const r = row(page, 'picture-text.pptx');
	await expect(r).toHaveAttribute('data-status', 'done', { timeout: 30_000 });
	await expect(r).toContainText('OCR could not start, so pictures of text were not read');
	expect(langRequests, 'start-up was retried once').toBeGreaterThanOrEqual(2);
});
