/**
 * A worker that dies mid-conversion fails only its own row (D3): the pool replaces the worker, the rest of the batch
 * still converts, the page never crashes, and Retry on the failed row then works. The crash is real: an uncaught
 * error thrown inside the engine worker while it converts a long file (a 10-minute WAV generated into
 * fixtures/large/local/), with "Files at once" set to 1 so the other files wait behind it.
 */
import { expect, test } from '@playwright/test';
import { addFiles, openBatch, probed, row, rows, settled, watchNetwork } from './helpers';
import { fixture } from './lib/cases';
import { largeWav } from './lib/large';

test('a worker crash fails only its row; the batch continues and Retry works', async ({ page, context, browserName }) => {
	// Firefox runs Playwright's worker.evaluate() in a sandbox: an error thrown there never reaches the worker's own
	// error handling, so the crash can't be simulated (string eval is blocked by the worker CSP). The pool's crash path
	// is the standard Worker "error" event, the same in every browser, and core's pool tests cover it.
	test.skip(browserName === 'firefox', "can't inject an uncaught worker error in Firefox from Playwright");
	test.setTimeout(240_000);
	const network = watchNetwork(context);
	let pageCrashed = false;
	page.on('crash', () => (pageCrashed = true));
	const long = largeWav(600);
	const small = ['audio/public/tone-stereo-44k.flac', 'audio/public/tone-mono-22k.mp3', 'data/public/people.csv', 'images/public/photo.png'].map(fixture);

	await openBatch(page);
	await addFiles(page, [long, ...small]);
	await expect(rows(page)).toHaveCount(5);
	await page.getByLabel('Files at once').selectOption('1');
	await probed(page);
	await page.getByRole('button', { name: 'Convert all' }).click();

	const big = row(page, 'tone-600s.wav');
	await expect(big).toHaveAttribute('data-status', 'converting');
	// Crash every engine worker (only one is converting; idle ones are simply replaced).
	const engines = page.workers().filter((w) => w.url().includes('/workers/engine.worker'));
	expect(engines.length, 'engine workers running').toBeGreaterThan(0);
	for (const w of engines) {
		await w.evaluate(() => {
			setTimeout(() => {
				throw new Error('QA: simulated engine crash');
			}, 0);
		}).catch(() => {});
	}

	await settled(page, 180_000);
	const report = async (when: string) =>
		console.log(`[${test.info().project.name}] ${when}:\n` + (await rows(page).evaluateAll((rs) => rs.map((r) => '  ' + (r as HTMLElement).innerText.replace(/\s+/g, ' ')).join('\n'))));
	await report('after the crash');
	await expect(big, 'the crashed row failed').toHaveAttribute('data-status', 'failed');
	await expect(big).toContainText(/stopped unexpectedly/);
	for (const p of small) await expect(row(page, p.split('/').pop()!), p).toHaveAttribute('data-status', 'done');
	expect(pageCrashed).toBe(false);

	// The pool spawned a fresh worker: retrying the crashed file now converts it.
	await page.getByRole('button', { name: 'Retry tone-600s.wav', exact: true }).click();
	await settled(page, 180_000);
	await report('after Retry');
	await expect(big).toHaveAttribute('data-status', 'done');
	expect(network).toEqual([]);
});
