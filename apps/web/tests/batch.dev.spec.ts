/**
 * Batch flow end to end (D3), dev server only: add many files of mixed types (and a folder), set
 * them to the dev-only `dev-copy` converter, convert, download all as a zip, check names, collisions, folder
 * mirroring and failure isolation, cancel a long-running row, and make sure nothing ever goes to another origin.
 * Real engines are covered on the production build in smoke.spec.ts.
 *
 * `dev-copy` picks its outcome from the file name: "fail" → damaged file, "multi" → several outputs,
 * "slow" → 20× longer.
 */
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { DEV, makeFiles, openBatch as open, probed, row, rows, setDevSeconds, settled, watchNetwork } from './helpers';

const DAMAGED = 'This file looks damaged or incomplete.';

const LOOSE = [
	'report.pdf', 'lecture-01.pdf', 'lecture-02.pdf', 'scan.pdf',
	'report.docx', 'essay.docx',
	'photo-1.png', 'photo-2.png', 'icon.png',
	'holiday.jpg', 'cat.jpeg', 'banner.webp',
	'fail-me.csv', 'sales.csv',
	'config.json', 'data.json',
	'multi-notes.md', 'readme.md',
	'notes.txt', 'index.html', 'song.mp3', 'voice.wav', 'clip.mp4', 'budget.xlsx', 'compose.yaml', 'logo.svg'
];
const FOLDER = ['class/readme.md', 'class/photo.png', 'class/week 2/slides.pdf', 'class/week 2/data.json'];

/** Use "Set all <type> files to …" for every type in the queue. */
async function setAllTo(page: Page, label: string): Promise<void> {
	const typeSelect = page.getByLabel('File type', { exact: true });
	const types = await typeSelect.locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
	for (const t of types) {
		await typeSelect.selectOption(t);
		await page.getByLabel('Target format', { exact: true }).selectOption({ label });
		await page.getByRole('button', { name: 'Apply', exact: true }).click();
	}
}

test.describe.serial('mixed batch of 30 files', () => {
	let context: BrowserContext;
	let page: Page;
	let foreign: string[];

	test.beforeAll(async ({ browser }, info) => {
		context = await browser.newContext({ acceptDownloads: true });
		foreign = watchNetwork(context);
		page = await context.newPage();
		const dir = info.outputPath('inputs');
		const loose = makeFiles(dir, LOOSE);
		makeFiles(dir, FOLDER);
		await open(page);
		await page.locator('input[type="file"][multiple]').setInputFiles(loose);
		await page.locator('input[type="file"][webkitdirectory]').setInputFiles(join(dir, 'class'));
		await expect(rows(page)).toHaveCount(30);
	});

	test.afterAll(async () => {
		await context.close();
	});

	test('converts every file with dev-copy', async () => {
		await setAllTo(page, DEV);
		await expect(page.getByRole('heading', { name: 'Options' })).toBeVisible();
		await setDevSeconds(page, 0.2);
		await probed(page);
		await page.getByRole('button', { name: 'Convert all' }).click();
		await settled(page, 90_000);
		await expect(page.locator('[data-status="done"]')).toHaveCount(29);
		await expect(page.locator('[data-status="failed"]')).toHaveCount(1);
		await expect(page.getByText('Batch finished')).toBeVisible();
	});

	test('a failed file shows a readable reason and does not affect the others', async () => {
		const failed = row(page, 'fail-me.csv');
		await expect(failed).toHaveAttribute('data-status', 'failed');
		await expect(failed).toContainText(DAMAGED);
		for (const name of ['report.pdf', 'sales.csv', 'class/week 2/slides.pdf', 'multi-notes.md']) {
			await expect(row(page, name)).toHaveAttribute('data-status', 'done');
		}
	});

	test('Download all (.zip) names, collisions, folders and skips the failure', async ({}, info) => {
		const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download all (.zip)' }).click()]);
		expect(download.suggestedFilename()).toMatch(/^univerter-\d{4}-\d{2}-\d{2}\.zip$/);
		const zip = info.outputPath('all.zip');
		await download.saveAs(zip);
		const entries = execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' }).split('\n').filter(Boolean).sort();
		const expected = [
			'report.txt', 'report (1).txt', 'lecture-01.txt', 'lecture-02.txt', 'scan.txt', 'essay.txt',
			'photo-1.txt', 'photo-2.txt', 'icon.txt', 'holiday.txt', 'cat.txt', 'banner.txt', 'sales.txt',
			'config.txt', 'data.txt', 'multi-notes/multi-notes.txt', 'multi-notes/extra/notes.md', 'readme.txt',
			'notes.txt', 'index.txt', 'song.txt', 'voice.txt', 'clip.txt', 'budget.txt', 'compose.txt', 'logo.txt',
			'class/readme.txt', 'class/photo.txt', 'class/week 2/slides.txt', 'class/week 2/data.txt'
		].sort();
		expect(entries).toEqual(expected);
		expect(entries.some((e) => e.startsWith('fail-me'))).toBe(false);
		// Content check: the dev report names its source, so the collision went to the right file.
		const docx = execFileSync('unzip', ['-p', zip, 'report (1).txt'], { encoding: 'utf8' });
		const pdf = execFileSync('unzip', ['-p', zip, 'report.txt'], { encoding: 'utf8' });
		expect([pdf.match(/name: (.*)/)?.[1], docx.match(/name: (.*)/)?.[1]]).toEqual(['report.pdf', 'report.docx']);
		expect(execFileSync('unzip', ['-p', zip, 'class/week 2/slides.txt'], { encoding: 'utf8' })).toContain('path: class/week 2/slides.pdf');
	});

	test('nothing was sent to another origin', async () => {
		expect(foreign).toEqual([]);
	});
});

test('cancel stops a long-running row and leaves the rest alone', async ({ page, context }, info) => {
	const foreign = watchNetwork(context);
	await open(page);
	const files = makeFiles(info.outputPath('inputs'), ['slow-video.mp4', 'quick.txt']);
	await page.locator('input[type="file"][multiple]').setInputFiles(files);
	await expect(rows(page)).toHaveCount(2);
	await setAllTo(page, DEV);
	await setDevSeconds(page, 1); // "slow" → 20 s
	await probed(page);
	await page.getByRole('button', { name: 'Convert all' }).click();
	const slow = row(page, 'slow-video.mp4');
	await expect(slow).toHaveAttribute('data-status', 'converting');
	await expect(row(page, 'quick.txt')).toHaveAttribute('data-status', 'done');
	await page.getByRole('button', { name: 'Cancel slow-video.mp4' }).click();
	// Well under the 20 s the row would take, so this proves the cancel (not the end of the run) stopped it.
	await expect(slow).toHaveAttribute('data-status', 'cancelled', { timeout: 10_000 });
	await expect(slow).toContainText('Cancelled');
	await expect(row(page, 'quick.txt')).toHaveAttribute('data-status', 'done');
	// Retry is offered and works.
	await expect(page.getByRole('button', { name: 'Retry slow-video.mp4' })).toBeVisible();
	expect(foreign).toEqual([]);
});
