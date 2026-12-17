/**
 * The app around the batch tool: navigation (sidebar, bottom tab bar, category and tool pages), the ⌘K palette,
 * tool pages defaulting their converter, the queue surviving client-side navigation, selection, the decimal
 * and the sitemap. Runs against the production build (`vite preview`); tests that need the dev-only `dev-copy`
 * converter live in *.dev.spec.ts.
 */
import { expect, test, type Page } from '@playwright/test';
import { REPO_URL, SITE_URL } from '../src/lib/site.ts';
import { addFiles, makeFiles, openBatch, row, rows, watchNetwork } from './helpers';

async function oneH1(page: Page, name: string | RegExp): Promise<void> {
	await expect(page.locator('h1')).toHaveCount(1);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
}

test('sidebar, category pages and tool pages link up, with landmarks and one h1 each', async ({ page, context }) => {
	const foreign = watchNetwork(context);
	await openBatch(page);
	await oneH1(page, 'Convert the whole batch.');
	await expect(page.getByRole('main')).toBeVisible();
	await expect(page.getByRole('contentinfo')).toBeVisible();
	await expect(page.getByRole('contentinfo').getByRole('link', { name: 'Open source' })).toHaveAttribute('href', REPO_URL);
	await expect(page).toHaveTitle(/Univerter/);
	await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `${SITE_URL}/`);

	// Skip link is the first tab stop and moves focus to main.
	await page.keyboard.press('Tab');
	const skip = page.getByRole('link', { name: 'Skip to content' });
	await expect(skip).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(page.locator('#main')).toBeFocused();

	const nav = page.getByRole('navigation', { name: 'Converters' });
	await nav.getByRole('link', { name: /Images/ }).click();
	await expect(page).toHaveURL(/\/images\/$/);
	await oneH1(page, 'Images');
	await expect(page.locator('[data-cat="images"]').first()).toBeAttached();
	await expect(nav.getByRole('link', { name: /Images/ })).toHaveAttribute('aria-current', 'page');
	await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `${SITE_URL}/images/`);

	// Featured card first, then the grid; each card links to a tool page.
	const card = page.getByRole('link', { name: 'Convert to JPG' });
	await expect(card).toHaveAttribute('href', '/convert/heic-to-jpg/');
	await card.click();
	await expect(page).toHaveURL(/\/convert\/heic-to-jpg\/$/);
	await oneH1(page, 'HEIC to JPG');
	await expect(page).toHaveTitle(/HEIC to JPG/);
	await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /HEIC/);
	// Support is shown up front, and the sidebar lists the category's tools with this one current.
	await expect(page.getByRole('status').filter({ hasText: /this browser/ })).toBeVisible();
	await expect(nav.getByRole('link', { name: 'HEIC to JPG' })).toHaveAttribute('aria-current', 'page');
	await expect(page.getByRole('heading', { name: 'How it works' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Is it private?' })).toBeVisible();
	await page.getByRole('list', { name: 'Related conversions' }).getByRole('link').first().click();
	await expect(page).toHaveURL(/\/convert\/[a-z0-9-]+\/$/);

	await page.getByRole('link', { name: 'Privacy' }).first().click();
	await oneH1(page, 'Privacy');
	expect(foreign).toEqual([]);
});

test('below 768px the sidebar is a bottom tab bar', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await openBatch(page);
	const nav = page.getByRole('navigation', { name: 'Converters' });
	const box = await nav.boundingBox();
	expect(box!.y + box!.height).toBeGreaterThan(800);
	await nav.getByRole('link', { name: /Audio/ }).click();
	await oneH1(page, 'Audio');
});

test('unknown pages get the 404 page inside the shell', async ({ page }) => {
	const res = await page.goto('/convert/nope-to-nothing/');
	expect(res?.status()).toBe(404);
	await oneH1(page, 'Nothing here.');
	await expect(page.getByRole('navigation', { name: 'Converters' })).toBeVisible();
});

test('⌘K palette finds converters by pair, opens them, and remembers recent ones', async ({ page }) => {
	await openBatch(page);
	const palette = page.getByRole('dialog', { name: 'Search converters' });
	await page.keyboard.press('ControlOrMeta+k');
	await expect(palette).toBeVisible();
	const input = palette.getByRole('combobox');
	await expect(input).toBeFocused();
	await input.fill('heic jpg');
	await expect(palette.getByRole('option').first()).toContainText('HEIC to JPG');
	await input.press('Enter');
	await expect(palette).toBeHidden();
	await expect(page).toHaveURL(/\/convert\/heic-to-jpg\/$/);
	await oneH1(page, 'HEIC to JPG');

	// Categories are searchable too; Esc closes and the search button reopens.
	await page.getByRole('button', { name: 'Search converters' }).click();
	await expect(palette).toBeVisible();
	await expect(palette.getByRole('group', { name: 'Recent' })).toContainText('HEIC to JPG');
	await input.fill('video');
	await expect(palette.getByRole('group', { name: 'Categories' }).getByRole('option', { name: /Video/ })).toBeVisible();
	await input.press('Escape');
	await expect(palette).toBeHidden();
	const stored = await page.evaluate(() => localStorage.getItem('univerter:recent'));
	expect(JSON.parse(stored!)).toEqual(['heic-to-jpg']);
});

test('a tool page defaults its own converter; other files keep their default', async ({ page }, info) => {
	await openBatch(page, '/convert/png-to-webp/');
	await oneH1(page, 'PNG to WebP');
	// The options for this converter are there before any file is added.
	await expect(page.getByRole('group', { name: 'Convert to WebP options' })).toBeVisible();
	await addFiles(page, makeFiles(info.outputPath('in'), ['photo.png', 'table.csv']));
	await expect(rows(page)).toHaveCount(2);
	await expect(page.getByLabel('Convert photo.png to')).toHaveValue('image-to-webp');
	await expect(page.getByLabel('Convert table.csv to')).toHaveValue('data-to-json');
	// On the home page the same PNG gets the usual default.
	await page.getByRole('navigation', { name: 'Converters' }).getByRole('link', { name: /Batch converter/ }).click();
	await oneH1(page, 'Convert the whole batch.');
	await addFiles(page, makeFiles(info.outputPath('in2'), ['other.png']));
	await expect(page.getByLabel('Convert other.png to')).toHaveValue('image-to-jpg');
});

test('the queue survives client-side navigation between home, category and tool pages', async ({ page }, info) => {
	await openBatch(page);
	await addFiles(page, makeFiles(info.outputPath('in'), ['a.md', 'b.csv', 'c.json']));
	await expect(rows(page)).toHaveCount(3);
	const nav = page.getByRole('navigation', { name: 'Converters' });
	await nav.getByRole('link', { name: /Data/ }).click();
	await oneH1(page, 'Data');
	await page.getByRole('link', { name: 'Convert to CSV' }).click();
	await oneH1(page, /to CSV$/);
	await expect(rows(page)).toHaveCount(3);
	await expect(row(page, 'b.csv')).toBeVisible();
	await page.getByRole('link', { name: 'Univerter home' }).first().click();
	await oneH1(page, 'Convert the whole batch.');
	await expect(rows(page)).toHaveCount(3);
});

test('sitemap lists home, categories, privacy, download and every tool page, but not /design', async ({ page, request }) => {
	const xml = await (await request.get('/sitemap.xml')).text();
	const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]!).pathname);
	expect(locs).toContain('/');
	expect(locs).toContain('/privacy/');
	expect(locs).toContain('/download/');
	expect(locs.some((p) => p.startsWith('/design'))).toBe(false);
	expect(new Set(locs).size).toBe(locs.length);
	// Cross-check against the pages themselves: every pair linked from every category page is in the sitemap.
	let tools = 0;
	for (const cat of ['documents', 'images', 'audio', 'video', 'data']) {
		expect(locs).toContain(`/${cat}/`);
		await page.goto(`/${cat}/`);
		const hrefs = await page.getByRole('list', { name: /^Every .* conversion$/ }).getByRole('link').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
		expect(hrefs.length).toBeGreaterThan(0);
		for (const h of hrefs) expect(locs).toContain(h);
		tools += hrefs.length;
	}
	expect(locs.length).toBe(tools + 8); // + home, 5 categories, privacy, download
	// Every entry carries a <lastmod> date.
	expect([...xml.matchAll(/<url><loc>[^<]+<\/loc><lastmod>\d{4}-\d{2}-\d{2}<\/lastmod><\/url>/g)].length).toBe(locs.length);
	const robots = await (await request.get('/robots.txt')).text();
	expect(robots).toContain(`Sitemap: ${SITE_URL}/sitemap.xml`);
	expect(robots).toContain('User-agent: *\nAllow: /');
	const design = await (await request.get('/design')).text();
	expect(design).toContain('name="robots" content="noindex"');
	// llms.txt links the categories and only pages that are in the sitemap.
	const llms = await (await request.get('/llms.txt')).text();
	expect(llms.startsWith('# Univerter\n')).toBe(true);
	const linked = [...llms.matchAll(/\]\((https:\/\/univerter\.app[^)]+)\)/g)].map((m) => new URL(m[1]!).pathname).filter((p) => p !== '/sitemap.xml');
	expect(linked.length).toBeGreaterThan(20);
	for (const p of linked) expect(locs).toContain(p);
});

test('structured data: JSON-LD blocks that parse and match the page', async ({ request }) => {
	const types = async (path: string) => {
		const html = await (await request.get(path)).text();
		return [...html.matchAll(/<script type="application\/ld\+json">([^<]*)<\/script>/g)].flatMap((m) => (JSON.parse(m[1]!)['@graph'] as { '@type': string }[]).map((n) => n['@type']));
	};
	expect(await types('/')).toEqual(['Organization', 'WebSite', 'WebApplication']);
	expect(await types('/convert/heic-to-jpg/')).toEqual(['WebApplication', 'BreadcrumbList']);
	expect(await types('/download/')).toEqual(['SoftwareApplication']);
	expect(await types('/privacy/')).toEqual([]);
	// The pair's description is the short answer shown under the heading.
	const html = await (await request.get('/convert/heic-to-jpg/')).text();
	const app = JSON.parse(html.match(/<script type="application\/ld\+json">([^<]*)<\/script>/)![1]!)['@graph'][0];
	expect(app.description).toMatch(/^Univerter converts HEIC photos from an iPhone to JPG for free in your browser/);
	expect(html.replace(/<[^>]+>/g, '')).toContain(app.description);
});
