/**
 * Phones: iPhone 15 (WebKit) and Pixel 7 (Chrome) device profiles (viewport, touch, UA, DPR), production build.
 * No page scrolls sideways, and the whole batch flow works by touch: pick files, change a row's target, remove a
 * row, convert, download one file and Download all, plus the ⌘K palette's touch alternative (the search button).
 * Tap targets are at least 24 × 24 px (WCAG 2.5.8) and nothing interactive sits outside the screen or under the
 * bottom tab bar.
 */
import { expect, test, type Page } from '@playwright/test';
import { addFiles, openBatch, probed, row, rows, settled, watchNetwork } from './helpers';
import { fixture } from './lib/cases';

/** Pages to check. There is no separate settings page: batch settings live on every tool page (options, "Files at once"). */
const PAGES = ['/', '/documents/', '/images/', '/audio/', '/video/', '/data/', '/convert/png-to-jpg/', '/convert/mp4-to-webm/', '/privacy/'];

async function noSideScroll(page: Page, what: string): Promise<void> {
	const m = await page.evaluate(() => {
		const vw = document.documentElement.clientWidth;
		// Elements sticking out on the right (ignoring ones clipped by an overflow container, e.g. scrollable tables).
		const out: string[] = [];
		for (const el of document.querySelectorAll<HTMLElement>('body *')) {
			const r = el.getBoundingClientRect();
			if (r.width === 0 || r.right <= vw + 1) continue;
			let clipped = false;
			for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
				const ox = getComputedStyle(p).overflowX;
				if (ox !== 'visible' && p.getBoundingClientRect().right <= vw + 1) {
					clipped = true;
					break;
				}
			}
			if (!clipped) out.push(`${el.tagName.toLowerCase()}.${[...el.classList].join('.')} right=${Math.round(r.right)}`);
		}
		return { vw, scroll: document.documentElement.scrollWidth, body: document.body.scrollWidth, out: out.slice(0, 5) };
	});
	expect(m.scroll, `${what}: page scrolls sideways (${JSON.stringify(m.out)})`).toBeLessThanOrEqual(m.vw);
	expect(m.body, `${what}: body wider than the screen`).toBeLessThanOrEqual(m.vw);
	expect(m.out, `${what}: elements past the right edge`).toEqual([]);
}

/** Visible, tappable (≥ 24 × 24), inside the screen horizontally. */
async function tappable(page: Page, loc: ReturnType<Page['locator']>, what: string): Promise<void> {
	await loc.scrollIntoViewIfNeeded();
	await expect(loc, what).toBeVisible();
	const b = (await loc.boundingBox())!;
	const vw = page.viewportSize()!.width;
	expect(b.width, `${what} width`).toBeGreaterThanOrEqual(24);
	expect(b.height, `${what} height`).toBeGreaterThanOrEqual(24);
	expect(b.x, `${what} left edge`).toBeGreaterThanOrEqual(0);
	expect(b.x + b.width, `${what} right edge`).toBeLessThanOrEqual(vw + 1);
}

test('no page scrolls sideways', async ({ page }) => {
	for (const path of PAGES) {
		await page.goto(path);
		await expect(page.getByRole('main')).toBeVisible();
		await page.waitForLoadState('load');
		await noSideScroll(page, path);
	}
});

test('the batch flow works by touch: pick, retarget, remove, convert, download one and all', async ({ page, context }) => {
	test.setTimeout(120_000);
	const network = watchNetwork(context);
	await openBatch(page);
	const files = ['images/public/photo.png', 'data/public/people.csv', 'audio/public/tone-stereo-44k.wav', 'docs/public/sample.md'].map(fixture);
	await addFiles(page, files);
	await expect(rows(page)).toHaveCount(4);
	await noSideScroll(page, 'home with a queue');

	// Per-row controls: the target menu and the remove button are on screen and big enough to tap.
	await tappable(page, page.getByLabel('Convert people.csv to'), 'people.csv target menu');
	await page.getByLabel('Convert people.csv to').selectOption({ label: 'YAML' });
	await expect(page.getByLabel('Convert people.csv to')).toHaveValue('data-to-yaml');
	const remove = page.getByRole('button', { name: 'Remove sample.md', exact: true });
	await tappable(page, remove, 'Remove button');
	await remove.tap();
	await expect(rows(page)).toHaveCount(3);

	await probed(page);
	const convert = page.getByRole('button', { name: 'Convert all' });
	await tappable(page, convert, 'Convert all');
	await convert.tap();
	await settled(page);
	await expect(page.locator('[role="row"][data-status="done"]')).toHaveCount(3);
	await noSideScroll(page, 'home with a finished queue');

	const one = page.getByRole('button', { name: 'Download people.csv', exact: true });
	await tappable(page, one, 'row Download button');
	const [single] = await Promise.all([page.waitForEvent('download'), one.tap()]);
	expect(single.suggestedFilename()).toBe('people.yaml');

	const all = page.getByRole('button', { name: 'Download all (.zip)' });
	await tappable(page, all, 'Download all');
	const [zip] = await Promise.all([page.waitForEvent('download'), all.tap()]);
	expect(zip.suggestedFilename()).toMatch(/\.zip$/);

	// Options and "Files at once" (the batch settings) are reachable and fit.
	await tappable(page, page.getByLabel('Files at once'), 'Files at once');
	await expect(row(page, 'photo.png')).toBeVisible();
	expect(network).toEqual([]);
});

test('search: the button is the touch alternative to ⌘K and finds a converter', async ({ page }) => {
	await openBatch(page);
	const button = page.getByRole('button', { name: 'Search converters' }).first();
	await tappable(page, button, 'Search button');
	await button.tap();
	const palette = page.getByRole('dialog', { name: 'Search converters' });
	await expect(palette).toBeVisible();
	await noSideScroll(page, 'search open');
	const box = (await palette.boundingBox())!;
	expect(box.x).toBeGreaterThanOrEqual(0);
	expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
	await palette.getByRole('combobox').fill('heic jpg');
	const option = palette.getByRole('option').first();
	await expect(option).toContainText('HEIC to JPG');
	await option.tap();
	await expect(page).toHaveURL(/\/convert\/heic-to-jpg\/$/);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('HEIC to JPG');
});

test('the bottom tab bar never hides the end of the page', async ({ page }) => {
	for (const path of ['/', '/convert/png-to-jpg/', '/privacy/']) {
		await page.goto(path);
		const nav = page.getByRole('navigation', { name: 'Converters' });
		await expect(nav).toBeVisible();
		await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
		const footer = page.getByRole('contentinfo');
		await expect(footer).toBeVisible();
		const [f, n] = [(await footer.boundingBox())!, (await nav.boundingBox())!];
		// At the very bottom, the footer's last line sits above the fixed tab bar.
		expect(f.y + f.height, `${path}: footer bottom vs tab bar top`).toBeLessThanOrEqual(n.y + 1);
		for (const link of await nav.getByRole('link').all()) await tappable(page, link, `${path} tab`);
	}
});
