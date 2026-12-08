#!/usr/bin/env node
// desktop-art: the Mac app's icons and the .dmg window background, from the shared icon design (scripts/lib/app-icon.mjs).
// Run by hand after changing the design: `node scripts/desktop-art.mjs`. Outputs are committed:
//   apps/desktop/src-tauri/icons/  icon.icns (16–1024 px), icon.png (512), 32x32.png, 128x128.png, 128x128@2x.png
//   apps/desktop/src-tauri/dmg/background.tiff  660 × 400 pt, 1× and 2× in one file (Finder picks the Retina one)
// The 1024 px master is rendered once (4× supersampled) and every size from 64 px up is area-filtered from it; 16 and
// 32 px use the hand-fitted small drawing. Window size and icon positions live in tauri.conf.json (bundle.macOS.dmg),
// and scripts/check-dmg.mjs checks a built .dmg against them.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CREAM, INK, iconRenderer, masterSvg, smallSvg } from './lib/app-icon.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const ICONS = join(ROOT, 'apps/desktop/src-tauri/icons');
const DMG = join(ROOT, 'apps/desktop/src-tauri/dmg');
const conf = JSON.parse(readFileSync(join(ROOT, 'apps/desktop/src-tauri/tauri.conf.json'), 'utf8')).bundle.macOS.dmg;

const r = await iconRenderer();
try {
	// ---- icons ----
	const master = await r.svg(masterSvg(), 1024);
	await r.check(master, 1024, 90);
	const sized = { 1024: master };
	for (const s of [512, 256, 128, 64]) {
		sized[s] = await r.downscale(master, s);
		await r.check(sized[s], s, Math.floor((s * 90) / 1024));
	}
	const small = { 16: await r.svg(smallSvg(16), 16), 32: await r.svg(smallSvg(32), 32) };
	await r.check(small[16], 16, 1);
	await r.check(small[32], 32, 2);

	const set = join(mkdtempSync(join(tmpdir(), 'univerter-icon-')), 'icon.iconset');
	mkdirSync(set);
	const entries = {
		icon_16x16: small[16], 'icon_16x16@2x': small[32], icon_32x32: small[32], 'icon_32x32@2x': sized[64],
		icon_128x128: sized[128], 'icon_128x128@2x': sized[256], icon_256x256: sized[256], 'icon_256x256@2x': sized[512],
		icon_512x512: sized[512], 'icon_512x512@2x': master
	};
	for (const [name, png] of Object.entries(entries)) writeFileSync(join(set, `${name}.png`), png);
	execFileSync('iconutil', ['-c', 'icns', '-o', join(ICONS, 'icon.icns'), set]);
	rmSync(join(set, '..'), { recursive: true, force: true });
	writeFileSync(join(ICONS, 'icon.png'), sized[512]);
	writeFileSync(join(ICONS, '32x32.png'), small[32]);
	writeFileSync(join(ICONS, '128x128.png'), sized[128]);
	writeFileSync(join(ICONS, '128x128@2x.png'), sized[256]);

	// ---- .dmg background ----
	const W = conf.windowSize.width;
	const H = conf.windowSize.height - 32; // the window size includes Finder's 32 pt title bar
	const app = conf.appPosition;
	const apps = conf.applicationFolderPosition;
	const font = (p) => `data:font/woff2;base64,${readFileSync(join(ROOT, 'node_modules', p)).toString('base64')}`;
	const DISPLAY = font('@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-wght-normal.woff2');
	const MONO = font('@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff2');
	const logo = `data:image/png;base64,${sized[256].toString('base64')}`;
	const chip = (t, c, x, y, rot) =>
		`<div style="position:absolute;left:${x}px;top:${y}px;transform:rotate(${rot}deg);padding:3px 11px;border-radius:999px;background:${c};border:1.5px solid ${INK};font:500 12px M;color:${INK}">${t}</div>`;
	// The arrow arcs from just right of the app icon to just left of the Applications folder (icons are 128 pt).
	const x0 = app.x + 78;
	const x1 = apps.x - 78;
	const y = app.y - 28;
	const mid = (x0 + x1) / 2;
	const doc = `<!doctype html><html><head><style>
@font-face { font-family: D; src: url(${DISPLAY}) format('woff2'); font-weight: 200 800; }
@font-face { font-family: M; src: url(${MONO}) format('woff2'); }
html, body { margin: 0; width: ${W}px; height: ${H}px; overflow: hidden; }
body { position: relative; background: ${CREAM}; background-image: radial-gradient(rgba(30,27,22,.09) 1px, transparent 1.2px); background-size: 18px 18px; font-family: D; color: ${INK}; }
</style></head><body>
<div style="position:absolute;left:22px;top:16px;display:flex;align-items:center;gap:6px">
	<img src="${logo}" width="64" height="64" alt="">
	<span style="font-weight:800;font-size:26px;letter-spacing:-0.03em">Univerter</span>
</div>
${chip('PDF', '#FBE38A', W - 205, 30, 6)}${chip('HEIC', '#FFB5CF', W - 145, 58, -7)}${chip('WAV', '#A8E6A1', W - 80, 30, 9)}${chip('PPTX', '#FFB98A', W - 190, 82, -4)}${chip('MOV', '#A9D4FF', W - 100, 92, 5)}
<svg style="position:absolute;left:0;top:0" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
	<path d="M${x0} ${y} C ${x0 + 42} ${y - 64}, ${x1 - 42} ${y - 64}, ${x1} ${y - 4}" fill="none" stroke="${INK}" stroke-width="4.5" stroke-linecap="round"/>
	<path d="M${x1 - 14.5} ${y - 10.8} L${x1} ${y - 4} L${x1 - 1.4} ${y - 20}" fill="none" stroke="${INK}" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>
</svg>
<div style="position:absolute;left:${mid - 100}px;width:200px;top:${y - 86}px;text-align:center;font-weight:700;font-size:17px;letter-spacing:-0.01em">Drag to install</div>
</body></html>`;
	const tmp = mkdtempSync(join(tmpdir(), 'univerter-dmg-'));
	writeFileSync(join(tmp, 'bg.png'), await r.html(doc, W, H, 1));
	writeFileSync(join(tmp, 'bg@2x.png'), await r.html(doc, W, H, 2));
	mkdirSync(DMG, { recursive: true });
	execFileSync('tiffutil', ['-cathidpicheck', join(tmp, 'bg.png'), join(tmp, 'bg@2x.png'), '-out', join(DMG, 'background.tiff')], { stdio: 'ignore' });
	rmSync(tmp, { recursive: true, force: true });
} finally {
	await r.close();
}
console.log('desktop art written: apps/desktop/src-tauri/icons/*, apps/desktop/src-tauri/dmg/background.tiff');
