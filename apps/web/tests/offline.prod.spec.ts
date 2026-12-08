/**
 * Offline (D6), on the production build served like the real host, in Chrome, Firefox and WebKit.
 *
 * 1. First visit installs the service worker. Offline straight away, each probe converter is tried once without
 *    ever having been used: that documents which engines are precached and which need one online use first (a
 *    converter that isn't available yet must say so on its row, never hang).
 * 2. Back online, each probe converter is used once (its engine chunks and /engines/** assets get runtime-cached).
 * 3. Offline again: reload, then every probe converter must convert for real. One that can't after one online use
 *    is a bug.
 * "Offline" is real in every browser: the test runs its own serve-build.mjs and stops it, as well as calling
 * context.setOffline(true) (which in Firefox doesn't stop worker or service-worker fetches on its own).
 * The cache contents and outcomes go to test-results/offline/<project>.json.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { addFiles, openBatch, row, settled, watchNetwork } from './helpers';
import { fixture } from './lib/cases';
import { startServer, stopServer } from './lib/server';

/** One converter per category, chosen for engines with lazily fetched assets (WASM, pdf.js worker, libheif, fonts). */
const PROBES: { slug: string; file: string }[] = [
	{ slug: 'markdown-to-pdf', file: 'docs/public/sample.md' },
	{ slug: 'pdf-to-png', file: 'pdf/public/table-and-lists.pdf' },
	{ slug: 'docx-to-markdown', file: 'docs/public/report.docx' },
	{ slug: 'heic-to-jpg', file: 'images/public/photo.heic' },
	{ slug: 'png-to-avif', file: 'images/public/photo.png' },
	{ slug: 'wav-to-mp3', file: 'audio/public/tone-stereo-44k.wav' },
	{ slug: 'mp4-to-webm', file: 'video/public/h264-aac-360p.mp4' },
	{ slug: 'xlsx-to-csv', file: 'data/public/workbook.xlsx' }
];

async function convertOn(page: Page, slug: string, file: string): Promise<{ status: string; text: string }> {
	await page.goto(`/convert/${slug}/`);
	await expect(page.locator('[data-ready]')).toBeAttached();
	const path = fixture(file);
	const name = path.split('/').pop()!;
	await addFiles(page, [path]);
	await expect(row(page, name)).toBeVisible();
	await expect(row(page, name)).not.toHaveAttribute('data-status', 'probing', { timeout: 30_000 });
	if ((await row(page, name).getAttribute('data-status')) === 'queued') {
		await page.getByRole('button', { name: 'Convert all' }).click();
		await settled(page, 90_000);
	}
	return {
		status: (await row(page, name).getAttribute('data-status'))!,
		text: (await row(page, name).locator('.c-status').innerText()).replace(/\s+/g, ' ').trim()
	};
}

const cacheContents = (page: Page) =>
	page.evaluate(async () => {
		const out: Record<string, string[]> = {};
		for (const k of await caches.keys()) out[k.replace(/-[^-]+$/, '')] = (await (await caches.open(k)).keys()).map((r) => new URL(r.url).pathname);
		return out;
	});

test('works offline: shell precached, every engine works offline after one online use', async ({ browser }, info) => {
	test.setTimeout(400_000);
	const port = 4420 + info.parallelIndex;
	const base = `http://localhost:${port}`;
	let server = await startServer(port);
	const context = await browser.newContext({ acceptDownloads: true, baseURL: base });
	const network = watchNetwork(context, base);
	const page = await context.newPage();
	const goOffline = async () => {
		await context.setOffline(true);
		await stopServer(server);
	};
	const goOnline = async () => {
		server = await startServer(port);
		await context.setOffline(false);
	};

	await openBatch(page);
	await page.waitForFunction(async () => {
		await navigator.serviceWorker.ready;
		return !!navigator.serviceWorker.controller;
	});
	const precached = await cacheContents(page);

	// 1. Offline before any use: precached or not?
	await goOffline();
	const beforeUse: Record<string, { status: string; text: string }> = {};
	for (const p of PROBES) beforeUse[p.slug] = await convertOn(page, p.slug, p.file);
	for (const [slug, r] of Object.entries(beforeUse)) {
		// Either it works (engine precached) or the row says so in words; never stuck.
		expect(['done', 'failed', 'unsupported'], slug).toContain(r.status);
		if (r.status !== 'done') expect(r.text, slug).toMatch(/couldn't be loaded|offline|connection|went wrong/i);
	}

	// 2. One online use of each.
	await goOnline();
	const online: Record<string, { status: string; text: string }> = {};
	for (const p of PROBES) online[p.slug] = await convertOn(page, p.slug, p.file);
	for (const [slug, r] of Object.entries(online)) expect(r.status, `${slug} online: ${r.text}`).toBe('done');
	const afterUse = await cacheContents(page);

	// 3. Offline again: reload and convert everything for real.
	await goOffline();
	await page.reload();
	await expect(page.locator('[data-ready]')).toBeAttached();
	const offline: Record<string, { status: string; text: string }> = {};
	for (const p of PROBES) offline[p.slug] = await convertOn(page, p.slug, p.file);

	const dir = join(info.project.outputDir, 'offline');
	mkdirSync(dir, { recursive: true });
	const summarise = (c: Record<string, string[]>) =>
		Object.fromEntries(Object.entries(c).map(([k, v]) => [k, { count: v.length, engines: v.filter((u) => u.startsWith('/engines/')).sort() }]));
	writeFileSync(
		join(dir, `${info.project.name}.json`),
		JSON.stringify({ precached: summarise(precached), afterUse: summarise(afterUse), beforeUse, online, offline }, null, 2)
	);
	for (const [slug, r] of Object.entries(offline)) expect(r.status, `${slug} offline after one online use: ${r.text}`).toBe('done');
	expect(network).toEqual([]);
	await context.close();
	await stopServer(server);
});
