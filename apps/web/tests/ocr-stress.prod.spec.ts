/**
 * Opt-in stress run of the OCR engine's first load (UNIVERTER_STRESS=1): a fresh browser profile, the PDF tool page,
 * OCR "Always" on the public slide-screenshot fixture, timed. UNIVERTER_STRESS_SW=block runs the same with the
 * service worker blocked, and UNIVERTER_STRESS_SW=ready waits until the service worker controls the page first (as in
 * a big batch, where OCR's first downloads go through it), to tell a service-worker problem from an engine one. One JSON line per run goes to
 * $UNIVERTER_STRESS_OUT; a run that doesn't finish within 45 s is recorded as a stall with its last stage label.
 *
 *   UNIVERTER_STRESS=1 npx playwright test ocr-stress --project=prod-firefox --repeat-each=40 --workers=3
 */
import { appendFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { addFiles, openBatch, probed } from './helpers';
import { fixture } from './lib/cases';

test.use({ serviceWorkers: process.env.UNIVERTER_STRESS_SW === 'block' ? 'block' : 'allow' });

test('stress: OCR engine first load (fresh profile)', async ({ page, browserName }, info) => {
	test.skip(!process.env.UNIVERTER_STRESS, 'opt-in: UNIVERTER_STRESS=1');
	test.setTimeout(120_000);
	await openBatch(page, '/convert/pdf-to-markdown/');
	if (process.env.UNIVERTER_STRESS_SW === 'ready') {
		// The batch case: OCR's first downloads go through an active service worker (cache miss, then cache.put).
		await page.waitForFunction(async () => !!(await navigator.serviceWorker.getRegistration())?.active, null, { timeout: 30_000 });
		await page.reload();
		await page.locator('[data-ready]').waitFor({ state: 'attached' });
		await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 10_000 });
	}
	const swAtStart = await page.evaluate(async () => {
		const r = await navigator.serviceWorker?.getRegistration();
		return r ? (r.active ? 'active' : r.installing ? 'installing' : r.waiting ? 'waiting' : 'none') : 'none';
	});
	await page.getByRole('group', { name: 'PDF to Markdown options' }).getByLabel('OCR', { exact: true }).selectOption({ label: 'Always for picture-of-text slides' });
	await addFiles(page, [fixture('pdf/public/slide-screenshot.pdf')]);
	await probed(page);
	const t0 = Date.now();
	await page.getByRole('button', { name: 'Convert all' }).click();
	const done = await page
		.waitForFunction(() => !document.querySelector('[role="row"][data-status="queued"],[role="row"][data-status="converting"]'), null, { timeout: 45_000 })
		.then(() => true)
		.catch(() => false);
	const label = (await page.locator('[role="row"][data-status] .reason').first().textContent().catch(() => '')) ?? '';
	const status = await page.locator('[role="row"][data-status]').first().getAttribute('data-status');
	const line = { browser: browserName, sw: process.env.UNIVERTER_STRESS_SW ?? 'allow', swAtStart, run: info.repeatEachIndex, ms: Date.now() - t0, done, status, label: label.trim() };
	if (process.env.UNIVERTER_STRESS_OUT) appendFileSync(process.env.UNIVERTER_STRESS_OUT, JSON.stringify(line) + '\n');
	expect(done, `stalled at "${line.label}"`).toBe(true);
});
