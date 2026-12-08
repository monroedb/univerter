/**
 * Queue row behaviour with the dev-only `dev-copy` converter (dev server only): selection, the decimal options
 * field, suggestions (one-click re-run of one file with row-only options), warnings on done rows, the three kinds of
 * unsupported row, and the memory warning. `dev-copy` decides by file name; see its "Outcome" help text.
 */
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { addFiles, DEV, makeFiles, openBatch, probed, row, rows, savedSettings, setDevSeconds, setTarget, settled } from './helpers';

test('selection: convert and remove only the selected rows', async ({ page }, info) => {
	await openBatch(page);
	await addFiles(page, makeFiles(info.outputPath('in'), ['one.txt', 'two.txt', 'three.txt']));
	await expect(rows(page)).toHaveCount(3);
	for (const n of ['one.txt', 'two.txt', 'three.txt']) await setTarget(page, n, DEV);
	await setDevSeconds(page, 0.2);
	await probed(page);
	await page.getByRole('checkbox', { name: 'Select two.txt' }).check();
	await expect(page.getByRole('button', { name: 'Convert selected (1)' })).toBeEnabled();
	await page.getByRole('button', { name: 'Convert selected (1)' }).click();
	await expect(row(page, 'two.txt')).toHaveAttribute('data-status', 'done');
	await expect(row(page, 'one.txt')).toHaveAttribute('data-status', 'queued');
	await page.getByRole('button', { name: 'Remove selected' }).click();
	await expect(rows(page)).toHaveCount(2);
	await expect(page.getByRole('button', { name: 'Convert all' })).toBeEnabled();
});

test('number options accept a comma or a dot and always show a dot', async ({ page }, info) => {
	await openBatch(page);
	await addFiles(page, makeFiles(info.outputPath('in'), ['n.txt']));
	await setTarget(page, 'n.txt', DEV);
	const field = page.getByRole('group', { name: `${DEV} options` }).getByLabel('Takes (s)');
	await expect(field).toHaveAttribute('inputmode', 'decimal');
	await field.fill('0,5');
	await expect(field).toHaveValue('0.5');
	await field.blur();
	await expect(field).toHaveValue('0.5');
	await expect(page.getByText(/must be|not a number/i)).toHaveCount(0);
});

test('a suggestion re-runs just that file with its options, and never touches saved settings', async ({ page }, info) => {
	await openBatch(page);
	await addFiles(page, makeFiles(info.outputPath('in'), ['suggest-me.txt', 'plain.txt']));
	await expect(rows(page)).toHaveCount(2);
	for (const n of ['suggest-me.txt', 'plain.txt']) await setTarget(page, n, DEV);
	await setDevSeconds(page, 0.5);
	await probed(page);
	await page.getByRole('button', { name: 'Convert all' }).click();
	await settled(page);

	const r = row(page, 'suggest-me.txt');
	await expect(r).toHaveAttribute('data-status', 'done');
	await expect(r.locator('[data-suggestion="dev-more"]')).toContainText('This could be better.');
	await expect(row(page, 'plain.txt').locator('[data-suggestion]')).toHaveCount(0);
	const before = await savedSettings(page);
	expect((before?.options as Record<string, Record<string, unknown>>)['dev-copy']).toMatchObject({ outcome: 'by-name' });

	await r.getByRole('button', { name: 'Try again better: suggest-me.txt' }).click();
	// The suggestion goes at once, the file runs again, and the new result has no suggestion.
	await expect(r.locator('[data-suggestion]')).toHaveCount(0);
	await expect(r).toHaveAttribute('data-status', 'done');
	await expect(r.locator('[data-suggestion]')).toHaveCount(0);
	await expect(r).toContainText('Done');

	// The re-run really used the suggestion's options (the dev report lists them).
	const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download suggest-me.txt' }).click()]);
	const text = readFileSync((await download.path())!, 'utf8');
	expect(text).toContain('"outcome":"ok"');

	// Row-only: the other row did not run again, the options panel and the saved settings are unchanged.
	await expect(row(page, 'plain.txt')).toHaveAttribute('data-status', 'done');
	await expect(page.getByRole('group', { name: `${DEV} options` }).getByLabel('Outcome')).toHaveValue('by-name');
	expect(await savedSettings(page)).toEqual(before);
	await page.reload();
	await expect(page.locator('[data-ready]')).toBeAttached();
	expect(await savedSettings(page)).toEqual(before);
});

test('warnings show on done rows, collapsed to "N warnings" when there are more than 2', async ({ page }, info) => {
	await openBatch(page);
	await addFiles(page, makeFiles(info.outputPath('in'), ['warn-two.txt', 'warnmany.txt', 'quiet.txt']));
	for (const n of ['warn-two.txt', 'warnmany.txt', 'quiet.txt']) await setTarget(page, n, DEV);
	await setDevSeconds(page, 0.2);
	await probed(page);
	await page.getByRole('button', { name: 'Convert all' }).click();
	await settled(page);

	const two = page.getByRole('list', { name: 'Warnings for warn-two.txt' });
	await expect(two.getByRole('listitem')).toHaveText(['Page 4 was scaled down to fit in memory.', '2 characters have no matching glyph and were replaced.']);

	const many = row(page, 'warnmany.txt');
	const summary = many.getByText('4 warnings');
	await expect(summary).toBeVisible();
	await expect(many.getByText('An embedded video on slide 9 was skipped.')).toBeHidden();
	await summary.click();
	await expect(many.getByText('An embedded video on slide 9 was skipped.')).toBeVisible();

	await expect(row(page, 'quiet.txt').getByRole('listitem')).toHaveCount(0);
});

test('unsupported rows say why: damaged file, wrong kind of file, or this browser; memory warnings show', async ({ page }, info) => {
	await openBatch(page);
	const names = ['damaged.txt', 'alien.md', 'oldbrowser.txt', 'huge-scan.txt', 'mystery.qqq', 'talk.key'];
	await addFiles(page, makeFiles(info.outputPath('in'), names));
	await expect(rows(page)).toHaveCount(6);
	for (const n of names.slice(0, 4)) await setTarget(page, n, DEV);
	await probed(page);

	await expect(row(page, 'damaged.txt')).toHaveAttribute('data-status', 'unsupported');
	await expect(row(page, 'damaged.txt')).toContainText('Damaged file');
	await expect(row(page, 'damaged.txt')).toContainText('The end of this file is missing');
	await expect(row(page, 'alien.md')).toContainText("Can't convert this kind of file");
	await expect(row(page, 'oldbrowser.txt')).toContainText('Not supported in this browser');
	await expect(row(page, 'mystery.qqq')).toContainText("Can't convert this kind of file");
	// Truly unknown: the generic reason. A type we recognise but can't convert yet is named instead.
	await expect(row(page, 'mystery.qqq')).toContainText("Univerter can't tell what kind of file this is.");
	await expect(row(page, 'talk.key')).toHaveAttribute('data-status', 'unsupported');
	await expect(row(page, 'talk.key')).toContainText("Keynote files aren't supported yet.");
	await expect(row(page, 'talk.key')).not.toContainText("can't tell what kind of file");
	await expect(row(page, 'huge-scan.txt')).toHaveAttribute('data-status', 'queued');
	await expect(row(page, 'huge-scan.txt')).toContainText(/probably too large for this device \(needs about [\d.]+ GB/);

	// A row this converter can't take can be pointed at another one.
	const other = page.getByLabel('Convert alien.md to');
	await expect(other).toBeEnabled();
	const first = await other
		.locator('option')
		.evaluateAll((os) => (os as HTMLOptionElement[]).find((o) => !o.disabled && o.value && o.value !== 'dev-copy')?.value);
	await other.selectOption(first!);
	await expect(row(page, 'alien.md')).not.toHaveAttribute('data-status', /unsupported|probing/);
});

test('a hung file never stays "converting": restarted once on a fresh worker, then "Stopped responding" with Retry', async ({ page }, info) => {
	// Dev builds only: a 1.5 s no-progress limit (3 s before the first report) instead of the production minute.
	await page.addInitScript(() => localStorage.setItem('univerter.dev.stallMs', '1500'));
	await openBatch(page);
	const names = ['hang.txt', 'fine.txt'];
	await addFiles(page, makeFiles(info.outputPath('in'), names));
	for (const n of names) await setTarget(page, n, DEV);
	await probed(page);
	await page.getByRole('button', { name: 'Convert all' }).click();

	await expect(row(page, 'fine.txt')).toHaveAttribute('data-status', 'done', { timeout: 15_000 });
	// First stall: the watchdog stops the hung worker and starts the file again by itself.
	await expect(row(page, 'hang.txt')).toContainText('No response, restarting', { timeout: 10_000 });
	// Second stall: the row gives up with a clear status and a Retry button; nothing is left "converting".
	await expect(row(page, 'hang.txt')).toHaveAttribute('data-status', 'failed', { timeout: 15_000 });
	await expect(row(page, 'hang.txt')).toContainText('Stopped responding');
	await expect(row(page, 'hang.txt')).toContainText('This file stopped responding, even after a restart. Try again.');
	await expect(page.locator('[role="row"][data-status="converting"]')).toHaveCount(0);
	const retry = row(page, 'hang.txt').getByRole('button', { name: 'Retry hang.txt' });
	await expect(retry).toBeVisible();
	// Retry starts it again (it hangs again here: cancel to finish the test cleanly).
	await retry.click();
	await expect(row(page, 'hang.txt')).toHaveAttribute('data-status', 'converting');
	await row(page, 'hang.txt').getByRole('button', { name: 'Cancel hang.txt' }).click();
	await expect(row(page, 'hang.txt')).toHaveAttribute('data-status', 'cancelled', { timeout: 10_000 });
});
