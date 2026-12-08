/**
 * Your own PDFs in one batch, shared by smoke.spec.ts (Chrome, `vite preview`) and local-corpus.prod.spec.ts (Firefox
 * and WebKit, serve-build): drop every PDF from `fixtures/pdf/local/` (gitignored) at once, convert, use the OCR offer
 * where it appears, and get one zip of clean .md files. Callers skip when the folder holds no PDFs. The checks are
 * content-free, so any private set of documents can be used.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { expect, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import { addFiles, openBatch, probed, rows, settled, watchNetwork } from '../helpers';
import { fixture } from './cases';

const DIR = fixture('pdf/local');
export const LOCAL_PDFS = existsSync(DIR) ? readdirSync(DIR).filter((f) => f.toLowerCase().endsWith('.pdf')).sort().map((f) => `${DIR}/${f}`) : [];
export const localPdfsPresent = () => LOCAL_PDFS.length > 0;
export const OCR_OFFER = /^Read \d+ (slides?|pages?) with OCR\b/;

export async function localBatch(page: Page, context: BrowserContext, info: TestInfo): Promise<void> {
	const foreign = watchNetwork(context);
	const n = LOCAL_PDFS.length;
	await openBatch(page);
	await addFiles(page, LOCAL_PDFS);
	await expect(rows(page)).toHaveCount(n);
	for (const p of LOCAL_PDFS) await expect(page.getByLabel(`Convert ${p.split('/').pop()!} to`)).toHaveValue('pdf-to-md');
	await probed(page);
	await page.getByRole('button', { name: 'Convert all' }).click();
	await settled(page, 60_000 + n * 30_000);
	const failed = page.locator('[data-status="failed"]');
	for (let i = 0; i < (await failed.count()); i++) console.log('FAILED ROW:', await failed.nth(i).innerText());
	await expect(page.locator('[data-status="done"]')).toHaveCount(n);

	// OCR "Ask" (the default, D15): where pictures of text were found, the one-click re-run works and the offer goes away.
	const offers = page.getByRole('button', { name: OCR_OFFER });
	const offered = await offers.count();
	for (let i = 0; i < offered; i++) {
		await offers.first().click();
		await settled(page, 120_000);
	}
	await expect(offers).toHaveCount(0);
	await expect(page.locator('[data-status="done"]')).toHaveCount(n);

	// One zip with one clean .md per PDF.
	const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download all (.zip)' }).click()]);
	const zip = info.outputPath('local.zip');
	await download.saveAs(zip);
	const entries = execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' }).split('\n').filter(Boolean).sort();
	expect(entries).toEqual(LOCAL_PDFS.map((p) => p.split('/').pop()!.replace(/\.pdf$/i, '.md')).sort());
	for (const entry of entries) {
		const md = execFileSync('unzip', ['-p', zip, entry], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
		expect(md.startsWith('# '), `${entry} starts with the document title`).toBe(true);
		expect(md, `${entry} has no private-use (Symbol font) glyphs`).not.toMatch(/[-]/);
		expect(md, `${entry} has no picture-text soup`).not.toContain('Start of picture text');
		expect(md.split('\n').filter((l) => /^\s*\d{1,2}\s*$/.test(l)), `${entry} has no bare number lines`).toEqual([]);
	}
	expect(foreign).toEqual([]);
}
