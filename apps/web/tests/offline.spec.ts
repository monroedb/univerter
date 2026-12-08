/**
 * Offline (production build under `vite preview`, service worker registered): load the app, run one conversion so
 * its engine chunk is fetched and cached, go offline, reload, navigate, and run the same converter again. The
 * offline result must be the converter's real result (today the docs engine is a stub that says "isn't available
 * yet"), never "couldn't be loaded" (engine-load-failed).
 */
import { expect, test, type Page } from '@playwright/test';
import { addFiles, makeFiles, openBatch, row, unsettled, watchNetwork } from './helpers';
const TOOL = '/convert/markdown-to-html/';
const LOAD_FAILED = "The converter couldn't be loaded";

/** Add the file on the tool page, convert it, and return its settled status and visible text. */
async function convertOnce(page: Page, file: string): Promise<{ status: string; text: string }> {
	await addFiles(page, [file]);
	const r = row(page, 'notes.md');
	await expect(r).toBeVisible();
	await expect(page.getByLabel('Convert notes.md to')).toHaveValue('md-to-html');
	await expect(unsettled(page).and(page.locator('[data-status="probing"]'))).toHaveCount(0);
	await page.getByRole('button', { name: 'Convert all' }).click();
	await expect(unsettled(page)).toHaveCount(0, { timeout: 60_000 });
	const status = (await r.getAttribute('data-status'))!;
	const text = (await r.locator('[role="cell"]').nth(-2).innerText()).trim();
	return { status, text };
}

test('works offline after first use: pages, navigation and a converter used once', async ({ browser }, info) => {
	const context = await browser.newContext();
	const foreign = watchNetwork(context);
	const page = await context.newPage();
	const [file] = makeFiles(info.outputPath('in'), ['notes.md']);

	// First visit installs the service worker; wait until it controls the page.
	await openBatch(page);
	await page.waitForFunction(async () => {
		await navigator.serviceWorker.ready;
		return !!navigator.serviceWorker.controller;
	});

	// Online: the tool page, one conversion (fetches the engine chunk through the service worker).
	await openBatch(page, TOOL);
	const online = await convertOnce(page, file!);
	expect(online.text).not.toContain(LOAD_FAILED);
	expect(['done', 'failed']).toContain(online.status);

	await context.setOffline(true);

	// Reload offline: the page comes from the cache and hydrates.
	await page.reload();
	await expect(page.locator('[data-ready]')).toBeAttached();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Markdown to HTML');

	// Navigation works offline: client-side, a precached page, and a page never visited (SPA fallback).
	await page.getByRole('navigation', { name: 'Converters' }).getByRole('link', { name: /Images/ }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Images');
	await page.goto('/data/');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Data');
	await page.goto('/convert/csv-to-yaml/');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('CSV to YAML');
	await expect(page.locator('[data-ready]')).toBeAttached();

	// The same converter again, offline: same real result, and never "couldn't be loaded".
	await page.goto(TOOL);
	await expect(page.locator('[data-ready]')).toBeAttached();
	const offline = await convertOnce(page, file!);
	expect(offline.text).not.toContain(LOAD_FAILED);
	expect(offline).toEqual(online);
	console.log(`offline result for ${TOOL}: ${offline.status}: ${offline.text.replace(/\s+/g, ' ')}`);
	if (offline.status === 'failed') expect(offline.text).toContain("isn't available yet");

	expect(foreign).toEqual([]);
	await context.close();
});
