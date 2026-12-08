// Generates the favicon (favicon.svg, favicon.ico) and the PWA / home-screen icons from the app icon design shared
// with the Mac app (scripts/lib/app-icon.mjs, design "A · Mint"), so the tab, the home screen and the Dock show the same
// mark. With `--og` it also redraws the OpenGraph share image (static/icons/og.png) from the in-page "U" mark
// (static/icons/mark.svg). Run by hand on a Mac after changing a design: `node scripts/make-icons.mjs [--og]`.
// Outputs are committed in static/.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { fullBleedSvg, iconRenderer, masterSvg, smallSvg } from '../../../scripts/lib/app-icon.mjs';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = resolve(WEB, '../..');
const STATIC = join(WEB, 'static');
const font = (p) => `data:font/woff2;base64,${readFileSync(join(ROOT, 'node_modules', p)).toString('base64')}`;
const DISPLAY = font('@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-wght-normal.woff2');
const MONO = font('@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff2');

const INK = '#1E1B16';
const CREAM = '#FAF5EA';
const mark = readFileSync(join(STATIC, 'icons/mark.svg'), 'utf8');

const page = (body, w, h) => `<!doctype html><html><head><style>
@font-face { font-family: D; src: url(${DISPLAY}) format('woff2'); font-weight: 200 800; }
@font-face { font-family: M; src: url(${MONO}) format('woff2'); }
html, body { margin: 0; width: ${w}px; height: ${h}px; overflow: hidden; background: transparent; }
.box { width: ${w}px; height: ${h}px; } .box > svg { display: block; width: 100%; height: 100%; }
</style></head><body><div class="box">${body}</div></body></html>`;

const og = `<div style="box-sizing:border-box;width:1200px;height:630px;padding:80px 90px;background:${CREAM};display:flex;flex-direction:column;justify-content:space-between;font-family:D;color:${INK}">
  <div style="display:flex;align-items:center;gap:28px"><div style="width:112px;height:112px">${mark.replace('width="64" height="64"', 'width="112" height="112"')}</div>
    <span style="font-size:72px;font-weight:800;letter-spacing:-0.04em">Univerter</span></div>
  <div style="font-size:92px;font-weight:800;letter-spacing:-0.045em;line-height:0.95;max-width:980px">Convert the whole batch. On your device.</div>
  <div style="display:flex;gap:14px;font-family:M;font-size:26px">
    ${[['PDF', '#FBE38A'], ['HEIC', '#FFB5CF'], ['WAV', '#A8E6A1'], ['MOV', '#A9D4FF'], ['CSV', '#FFB98A'], ['Nothing is uploaded', '#D9CCFF']]
			.map(([t, c]) => `<span style="padding:8px 20px;border-radius:999px;background:${c};border:2px solid ${INK}">${t}</span>`)
			.join('')}
  </div></div>`;

/** ICO with PNG-compressed entries (supported by every current browser). */
function ico(pngs) {
	const header = Buffer.alloc(6 + 16 * pngs.length);
	header.writeUInt16LE(0, 0);
	header.writeUInt16LE(1, 2);
	header.writeUInt16LE(pngs.length, 4);
	let offset = header.length;
	pngs.forEach(({ size, data }, i) => {
		const e = 6 + 16 * i;
		header.writeUInt8(size >= 256 ? 0 : size, e);
		header.writeUInt8(size >= 256 ? 0 : size, e + 1);
		header.writeUInt16LE(1, e + 4);
		header.writeUInt16LE(32, e + 6);
		header.writeUInt32LE(data.length, e + 8);
		header.writeUInt32LE(offset, e + 12);
		offset += data.length;
	});
	return Buffer.concat([header, ...pngs.map((p) => p.data)]);
}

// ---- app icon design: favicon and PWA icons ----
const r = await iconRenderer();
try {
	// favicon.svg: the 16 px drawing (on whole pixels at 16 and 32 device px, so tabs stay crisp at 1× and 2×)
	writeFileSync(join(STATIC, 'favicon.svg'), smallSvg(16).replace('<svg ', '<svg width="16" height="16" ') + '\n');
	const icoImages = [
		{ size: 16, data: await r.svg(smallSvg(16), 16) },
		{ size: 32, data: await r.svg(smallSvg(32), 32) },
		{ size: 48, data: await r.svg(smallSvg(16), 48) }
	];
	writeFileSync(join(STATIC, 'favicon.ico'), ico(icoImages));
	// "any" icons: the Mac icon itself, area-filtered from its 1024 px master
	const master = await r.svg(masterSvg(), 1024);
	for (const size of [192, 512]) {
		const png = await r.downscale(master, size);
		await r.check(png, size, Math.floor((size * 90) / 1024));
		writeFileSync(join(STATIC, `icons/icon-${size}.png`), png);
	}
	// maskable (Android) and the iOS home-screen icon: full-bleed squares the platform masks itself
	writeFileSync(join(STATIC, 'icons/maskable-512.png'), await r.svg(fullBleedSvg(), 512));
	writeFileSync(join(STATIC, 'icons/apple-touch-icon.png'), await r.svg(fullBleedSvg(), 180));
} finally {
	await r.close();
}

// ---- OpenGraph share image (only with --og) ----
if (process.argv.includes('--og')) {
	const browser = await chromium.launch({ channel: 'chrome', headless: true });
	// a fresh page at the final size: resizing one page between screenshots makes Chrome tile stale content
	const tab = await browser.newPage({ viewport: { width: 1200, height: 630 } });
	await tab.setContent(page(og, 1200, 630));
	await tab.evaluate(() => document.fonts.ready);
	writeFileSync(join(STATIC, 'icons/og.png'), await tab.screenshot({ clip: { x: 0, y: 0, width: 1200, height: 630 } }));
	await browser.close();
}
console.log('favicon and PWA icons written to static/ (og.png only with --og)');
