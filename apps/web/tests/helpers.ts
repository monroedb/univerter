import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

export const DEV = 'Dev: test conversion';

/** The origin of the server this project runs against (dev 5175 or preview 4175). */
export const origin = () => new URL(test.info().project.use.baseURL!).origin;

/**
 * Every request that breaks the privacy rule: any request to another origin (blob:/data: are local), and any
 * non-GET request at all, even to our own origin (the app only ever downloads its own files; uploading is what we
 * promise never to do). Entries are "<url>" for foreign GETs and "<METHOD> <url>" otherwise. Covers pages, and in
 * Chromium also dedicated workers and the service worker; Firefox and WebKit report page requests only.
 */
export function watchNetwork(context: BrowserContext, from = origin()): string[] {
	const bad: string[] = [];
	const check = (r: { url(): string; method(): string }) => {
		const url = r.url();
		if (url.startsWith('blob:') || url.startsWith('data:')) return;
		const method = r.method();
		if (method !== 'GET') bad.push(`${method} ${url}`);
		else if (new URL(url).origin !== from) bad.push(url);
	};
	context.on('request', check);
	return bad;
}

export function makeFiles(dir: string, names: readonly string[]): string[] {
	return names.map((name) => {
		const path = join(dir, name);
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, `test file ${name}\n`.repeat(8));
		return path;
	});
}

/** Open a page with the batch tool and wait until it is hydrated. */
export async function openBatch(page: Page, path = '/'): Promise<void> {
	// Use the download fallback (<a download>) so zips arrive as Playwright downloads, not a native picker.
	await page.addInitScript(() => {
		delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker;
	});
	await page.goto(path);
	await expect(page.locator('[data-ready]')).toBeAttached();
}

export const rows = (page: Page) => page.locator('[role="row"][data-status]');
export const row = (page: Page, name: string) => rows(page).filter({ has: page.locator(`[title="${name}"]`) });
export const unsettled = (page: Page) =>
	page.locator('[role="row"][data-status="queued"], [role="row"][data-status="probing"], [role="row"][data-status="converting"]');
export const addFiles = (page: Page, files: string[]) => page.locator('input[type="file"][multiple]').setInputFiles(files);

/** Wait until no row is still being checked (the probe decides whether a row can run). */
export const probed = (page: Page) => expect(page.locator('[role="row"][data-status="probing"]')).toHaveCount(0);

/** Wait until every row has settled (done, failed, cancelled or unsupported). */
export const settled = (page: Page, timeout = 60_000) => expect(unsettled(page)).toHaveCount(0, { timeout });

/** Set one row's "Convert to" menu and wait for its probe. */
export async function setTarget(page: Page, name: string, label: string): Promise<void> {
	const select = page.getByLabel(`Convert ${name} to`);
	await select.selectOption({ label });
	await expect(select).toHaveValue(/.+/);
	await expect(row(page, name)).not.toHaveAttribute('data-status', 'probing');
}

/** The dev converter's "Takes" option (seconds per file; the field snaps to steps of 0.5). */
export async function setDevSeconds(page: Page, seconds: number): Promise<void> {
	const field = page.getByRole('group', { name: `${DEV} options` }).getByLabel('Takes (s)');
	await field.fill(String(seconds));
	await field.blur();
}

/** The settings object the app keeps in localStorage. */
export const savedSettings = (page: Page) =>
	page.evaluate(() => JSON.parse(localStorage.getItem('univerter:settings') ?? 'null') as Record<string, unknown> | null);
