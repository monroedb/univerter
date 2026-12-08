// live-check: browser checks against a deployed site (Chrome): isolation, service worker, one conversion per category + OCR,
// every request recorded (origin + method), then the same conversions offline.
//   node apps/web/scripts/live-check.mjs https://univerter.pages.dev   (docs/deploy.md, "After deploying")
import { chromium } from 'playwright';
const U = (process.argv[2] ?? 'https://univerter.pages.dev').replace(/\/$/, '');
const F = new URL('../../../fixtures/', import.meta.url).pathname;
const cases = [
	['pdf-to-markdown', 'pdf/public/footnotes.pdf'],
	['png-to-jpg', 'images/public/photo.png'],
	['heic-to-jpg', 'images/public/photo-exif-orientation6.heic'],
	['wav-to-mp3', 'audio/public/tone-stereo-44k.wav'],
	['mp4-to-webm', 'video/public/h264-aac-360p.mp4'],
	['docx-to-markdown', 'docs/public/report.docx'],
	['markdown-to-pdf', 'docs/public/sample.md'],
	['csv-to-json', 'data/public/orders-semicolon-bom.csv']
];
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({ acceptDownloads: true });
const foreign = [], nonGet = [], errors = [];
let total = 0;
ctx.on('request', (r) => {
	total++;
	const u = r.url();
	if (u.startsWith('blob:') || u.startsWith('data:')) return;
	if (new URL(u).origin !== U) foreign.push(u);
	if (r.method() !== 'GET') nonGet.push(`${r.method()} ${u}`);
});
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await page.goto(U + '/');
await page.locator('[data-ready]').waitFor({ state: 'attached' });
const coi = await page.evaluate(() => crossOriginIsolated);
await page.waitForFunction(async () => !!(await navigator.serviceWorker.getRegistration())?.active, null, { timeout: 30000 });
console.log(`crossOriginIsolated: ${coi}; service worker active: true; SharedArrayBuffer: ${await page.evaluate(() => typeof SharedArrayBuffer)}`);
async function convert(slug, file, ocr) {
	await page.goto(`${U}/convert/${slug}/`);
	await page.locator('[data-ready]').waitFor({ state: 'attached' });
	if (ocr) await page.getByRole('group', { name: 'PDF to Markdown options' }).getByLabel('OCR', { exact: true }).selectOption({ label: 'Always for picture-of-text slides' });
	await page.locator('input[type="file"][multiple]').setInputFiles(F + file);
	await page.waitForFunction(() => document.querySelector('[role="row"][data-status]') && !document.querySelector('[role="row"][data-status="probing"]'), null, { timeout: 60000 });
	const t0 = Date.now();
	await page.getByRole('button', { name: 'Convert all' }).click();
	await page.waitForFunction(() => !document.querySelector('[role="row"][data-status="queued"],[role="row"][data-status="converting"]'), null, { timeout: 180000 });
	const row = page.locator('[role="row"][data-status]').first();
	const status = await row.getAttribute('data-status');
	const out = (await row.textContent()).match(/Output\s*([\d.]+\s*[KMG]?B)/)?.[1] ?? '';
	return `${status} ${((Date.now() - t0) / 1000).toFixed(1)} s ${out}`;
}
const rows = [];
for (const [slug, file] of cases) if (file) rows.push([slug, await convert(slug, file)]);
rows.push(['pdf-to-markdown + OCR Always (slide-screenshot.pdf)', await convert('pdf-to-markdown', 'pdf/public/slide-screenshot.pdf', true)]);
console.log('\nONLINE'); for (const [s, r] of rows) console.log(`  ${s.padEnd(52)} ${r}`);
const onlineReqs = total;
await ctx.setOffline(true);
const off = [];
for (const [slug, file] of cases) if (file) off.push([slug, await convert(slug, file)]);
off.push(['pdf-to-markdown + OCR Always (slide-screenshot.pdf)', await convert('pdf-to-markdown', 'pdf/public/slide-screenshot.pdf', true)]);
console.log('\nOFFLINE (after one online use)'); for (const [s, r] of off) console.log(`  ${s.padEnd(52)} ${r}`);
console.log(`\nrequests: ${total} (${onlineReqs} online); to other origins: ${foreign.length}${foreign.length ? ' ' + foreign.slice(0, 5).join(' ') : ''}; non-GET: ${nonGet.length}${nonGet.length ? ' ' + nonGet.slice(0, 5).join(' ') : ''}`);
console.log(`console/page errors: ${errors.length}${errors.length ? '\n  ' + errors.slice(0, 6).join('\n  ') : ''}`);
await browser.close();
process.exit(coi && !foreign.length && !nonGet.length && !errors.length && [...rows, ...off].every(([, r]) => r.startsWith('done')) ? 0 : 1);
