// Generates the PWA icons, favicon and OpenGraph image from the "U" mark (static/icons/mark.svg) with headless
// Chrome. Run by hand after changing the mark: `node scripts/make-icons.mjs`. Outputs are committed in static/.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = resolve(WEB, '../..');
const STATIC = join(WEB, 'static');
const font = (p) => `data:font/woff2;base64,${readFileSync(join(ROOT, 'node_modules', p)).toString('base64')}`;
const DISPLAY = font('@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-wght-normal.woff2');
const MONO = font('@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff2');

const INK = '#1E1B16';
const TEAL = '#BDEDE4';
const CREAM = '#FAF5EA';
const U = `<path d="M19 15v17a11 11 0 0 0 22 0V15" fill="none" stroke="${INK}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>`;
const mark = readFileSync(join(STATIC, 'icons/mark.svg'), 'utf8');
/** Full-bleed teal square with the U inside the maskable safe zone (centre 80%). */
const maskable = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="${TEAL}"/><g transform="translate(8 8.8) scale(0.8)">${U}</g></svg>`;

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

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const tab = await browser.newPage();
async function shot(html, w, h, transparent = true) {
	await tab.setViewportSize({ width: w, height: h });
	await tab.setContent(page(html, w, h));
	await tab.evaluate(() => document.fonts.ready);
	return tab.screenshot({ omitBackground: transparent, clip: { x: 0, y: 0, width: w, height: h } });
}

for (const size of [192, 512]) writeFileSync(join(STATIC, `icons/icon-${size}.png`), await shot(mark, size, size));
writeFileSync(join(STATIC, 'icons/maskable-512.png'), await shot(maskable, 512, 512, false));
writeFileSync(join(STATIC, 'icons/apple-touch-icon.png'), await shot(maskable, 180, 180, false));
writeFileSync(join(STATIC, 'icons/og.png'), await shot(og, 1200, 630, false));
const small = [];
for (const size of [16, 32, 48]) small.push({ size, data: await shot(mark, size, size) });
writeFileSync(join(STATIC, 'favicon.ico'), ico(small));
await browser.close();
console.log('icons written to static/icons and static/favicon.ico');
