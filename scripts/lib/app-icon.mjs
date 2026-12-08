// The Univerter app icon (design "A · Mint", chosen 2026-12-08): a full-bleed pastel-teal rounded square on Apple's
// macOS icon grid with the ink "U" of the favicon, plus a renderer that keeps every edge smooth.
//
// Shared by scripts/desktop-art.mjs (the Mac app's icons and .dmg background) and apps/web/scripts/make-icons.mjs
// (favicon, PWA icons), so the app, the installer window and the website show the same mark.
//
// Rendering: SVGs are rasterised by macOS's own renderer (CoreSVG, analytic antialiasing; scripts/lib/svg-raster.swift)
// straight into sRGB PNGs. A browser screenshot leaves stair-stepped curves (the old icon's "grainy" U). Smaller sizes
// are area-filtered from the 1024 px master (premultiplied alpha, in Chrome's canvas). Pages with text (the .dmg
// background) are rendered by headless Chrome at 4× and averaged down the same way; each on a fresh page, because
// resizing one page between screenshots makes Chrome tile stale content into the image (the old icons' cut-off copy).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const { chromium } = createRequire(`${ROOT}package.json`)('playwright');

export const INK = '#1E1B16';
export const TEAL = '#BDEDE4';
export const CREAM = '#FAF5EA';

/** Apple's continuous-corner rounded rectangle (the macOS 11+ icon shape), as an SVG path. */
export function squircle(x, y, w, h, r) {
	const [a, b, c, d, e, f, g] = [1.52866483, 1.08849323, 0.86840689, 0.63149399, 0.074911, 0.37282392, 0.16905899].map((k) => k * r);
	const R = x + w;
	const B = y + h;
	const n = (v) => String(Math.round(v * 1000) / 1000);
	return [
		`M${n(x + a)} ${n(y)}`, `L${n(R - a)} ${n(y)}`,
		`C${n(R - b)} ${n(y)} ${n(R - c)} ${n(y)} ${n(R - d)} ${n(y + e)}`, `C${n(R - f)} ${n(y + g)} ${n(R - g)} ${n(y + f)} ${n(R - e)} ${n(y + d)}`, `C${n(R)} ${n(y + c)} ${n(R)} ${n(y + b)} ${n(R)} ${n(y + a)}`,
		`L${n(R)} ${n(B - a)}`,
		`C${n(R)} ${n(B - b)} ${n(R)} ${n(B - c)} ${n(R - e)} ${n(B - d)}`, `C${n(R - g)} ${n(B - f)} ${n(R - f)} ${n(B - g)} ${n(R - d)} ${n(B - e)}`, `C${n(R - c)} ${n(B)} ${n(R - b)} ${n(B)} ${n(R - a)} ${n(B)}`,
		`L${n(x + a)} ${n(B)}`,
		`C${n(x + b)} ${n(B)} ${n(x + c)} ${n(B)} ${n(x + d)} ${n(B - e)}`, `C${n(x + f)} ${n(B - g)} ${n(x + g)} ${n(B - f)} ${n(x + e)} ${n(B - d)}`, `C${n(x)} ${n(B - c)} ${n(x)} ${n(B - b)} ${n(x)} ${n(B - a)}`,
		`L${n(x)} ${n(y + a)}`,
		`C${n(x)} ${n(y + b)} ${n(x)} ${n(y + c)} ${n(x + e)} ${n(y + d)}`, `C${n(x + g)} ${n(y + f)} ${n(x + f)} ${n(y + g)} ${n(x + d)} ${n(y + e)}`, `C${n(x + c)} ${n(y)} ${n(x + b)} ${n(y)} ${n(x + a)} ${n(y)}`,
		'Z'
	].join(' ');
}

/** The favicon's U (viewBox 64: stroke 9, spans x 14.5–45.5, y 10.5–47.5), centred at (cx, cy) and scaled. */
const U = (cx, cy, scale) =>
	`<g transform="translate(${cx} ${cy}) scale(${scale}) translate(-30 -29)"><path d="M19 15v17a11 11 0 0 0 22 0V15" fill="none" stroke="${INK}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/></g>`;
/** A soft top light and a faint teal base, as on macOS icons. */
const SHEEN = `<linearGradient id="sheen" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0.22"/><stop offset="0.55" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#0B6E68" stop-opacity="0.10"/></linearGradient>`;

/** The 1024 px master: an 824 px body with 100 px margins (Apple's grid), no shadow (macOS adds its own). */
export function masterSvg() {
	const body = squircle(100, 100, 824, 824, 185.4);
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><defs>${SHEEN}</defs><path d="${body}" fill="${TEAL}"/><path d="${body}" fill="url(#sheen)"/>${U(512, 512, 13.2)}</svg>`;
}

/**
 * Hand-fitted drawings for 16 and 32 px (app icon list sizes, favicons): the body and the U's straight strokes on
 * whole pixels, so they stay crisp where the master would blur. Same design, same proportions.
 */
export function smallSvg(px) {
	const body = px === 16 ? squircle(1, 1, 14, 14, 3.2) : squircle(3, 3, 26, 26, 5.85);
	const u = px === 16 ? 'M6 5v4a2 2 0 0 0 4 0V5' : 'M12 10v8a4 4 0 0 0 8 0V10';
	const sw = px === 16 ? 2 : 4;
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${px} ${px}"><path d="${body}" fill="${TEAL}"/><path d="${u}" fill="none" stroke="${INK}" stroke-width="${sw}" stroke-linecap="round"/></svg>`;
}

/**
 * The in-page logo (website header, OpenGraph image): the icon's body without the grid margins, 64-unit viewBox, no
 * sheen (it's drawn at 28–112 px). Written to apps/web/static/icons/mark.svg by make-icons.mjs.
 */
export function logoSvg() {
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64"><path d="${squircle(0, 0, 64, 64, 14.4)}" fill="${TEAL}"/>${U(32, 32, (13.2 * 64) / 824)}</svg>`;
}

/** Full-bleed square (PWA "maskable" and the iOS home-screen icon, which the platform masks itself). */
export function fullBleedSvg() {
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><defs>${SHEEN}</defs><rect width="1024" height="1024" fill="${TEAL}"/><rect width="1024" height="1024" fill="url(#sheen)"/>${U(512, 512, 15.6)}</svg>`;
}

/**
 * A Chrome-backed renderer. `svg(markup, size)` → PNG of the SVG at size × size, 4× supersampled.
 * `html(markup, w, h, scale)` → PNG of a page (fonts loaded), rendered at 4× and averaged down to `scale`.
 * `downscale(png, size)` → an area-filtered smaller copy of a square PNG (sizes derived from the master).
 */
export async function iconRenderer() {
	const browser = await chromium.launch({ channel: 'chrome', headless: true });
	const work = mkdtempSync(join(tmpdir(), 'univerter-icons-'));
	const raster = join(work, 'svg-raster');
	execFileSync('swiftc', ['-O', fileURLToPath(new URL('./svg-raster.swift', import.meta.url)), '-o', raster], { stdio: 'inherit' });
	let n = 0;
	/** CoreSVG: the SVG at exactly size × size, antialiased. */
	function coreSvg(svg, size) {
		const src = join(work, `${++n}.svg`);
		const out = join(work, `${n}.png`);
		writeFileSync(src, svg.replace('<svg ', `<svg width="${size}" height="${size}" `));
		execFileSync(raster, [src, out, String(size), String(size)]);
		return readFileSync(out);
	}
	async function capture(doc, w, h) {
		const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
		try {
			await page.setContent(doc);
			await page.evaluate(() => document.fonts.ready);
			return await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: w, height: h } });
		} finally {
			await page.close();
		}
	}
	/** Area-average a PNG down to w × h (premultiplied alpha), in the browser's canvas. */
	async function shrink(png, w, h) {
		const page = await browser.newPage();
		try {
			const b64 = await page.evaluate(
				async ([src, W, H]) => {
					const img = new Image();
					img.src = `data:image/png;base64,${src}`;
					await img.decode();
					const sw = img.naturalWidth;
					const sh = img.naturalHeight;
					const c = new OffscreenCanvas(sw, sh).getContext('2d');
					c.drawImage(img, 0, 0);
					const s = c.getImageData(0, 0, sw, sh).data;
					// premultiplied float copy
					const pm = new Float64Array(sw * sh * 4);
					for (let i = 0; i < sw * sh; i++) {
						const a = s[i * 4 + 3] / 255;
						pm[i * 4] = s[i * 4] * a;
						pm[i * 4 + 1] = s[i * 4 + 1] * a;
						pm[i * 4 + 2] = s[i * 4 + 2] * a;
						pm[i * 4 + 3] = a;
					}
					// separable box filter with fractional edges: weights of source cells overlapping each target cell
					const weights = (n, N) => {
						const k = n / N;
						return Array.from({ length: N }, (_, t) => {
							const lo = t * k;
							const hi = lo + k;
							const out = [];
							for (let i = Math.floor(lo); i < Math.ceil(hi); i++) out.push([i, Math.min(hi, i + 1) - Math.max(lo, i)]);
							return out;
						});
					};
					const wx = weights(sw, W);
					const wy = weights(sh, H);
					const tmp = new Float64Array(W * sh * 4);
					for (let y = 0; y < sh; y++)
						for (let x = 0; x < W; x++) {
							let r = 0, g = 0, b = 0, a = 0, t = 0;
							for (const [i, w] of wx[x]) {
								const o = (y * sw + i) * 4;
								r += pm[o] * w; g += pm[o + 1] * w; b += pm[o + 2] * w; a += pm[o + 3] * w; t += w;
							}
							const o = (y * W + x) * 4;
							tmp[o] = r / t; tmp[o + 1] = g / t; tmp[o + 2] = b / t; tmp[o + 3] = a / t;
						}
					const out = new ImageData(W, H);
					for (let y = 0; y < H; y++)
						for (let x = 0; x < W; x++) {
							let r = 0, g = 0, b = 0, a = 0, t = 0;
							for (const [j, w] of wy[y]) {
								const o = (j * W + x) * 4;
								r += tmp[o] * w; g += tmp[o + 1] * w; b += tmp[o + 2] * w; a += tmp[o + 3] * w; t += w;
							}
							a /= t;
							const o = (y * W + x) * 4;
							out.data[o] = a ? Math.round(r / t / a) : 0;
							out.data[o + 1] = a ? Math.round(g / t / a) : 0;
							out.data[o + 2] = a ? Math.round(b / t / a) : 0;
							out.data[o + 3] = Math.round(a * 255);
						}
					const oc = new OffscreenCanvas(W, H);
					oc.getContext('2d').putImageData(out, 0, 0);
					const blob = await oc.convertToBlob({ type: 'image/png' });
					const bytes = new Uint8Array(await blob.arrayBuffer());
					let bin = '';
					for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
					return btoa(bin);
				},
				[png.toString('base64'), w, h]
			);
			return Buffer.from(b64, 'base64');
		} finally {
			await page.close();
		}
	}
	const SS = 4;
	return {
		svg: async (svg, size) => coreSvg(svg, size),
		html: async (doc, w, h, scale) => {
			// the page is laid out at w × h CSS px and zoomed 4×·scale; averaged back down to (w·scale) × (h·scale)
			const zoomed = doc.replace('<html>', `<html style="zoom:${SS * scale}">`);
			return shrink(await capture(zoomed, w * SS * scale, h * SS * scale), w * scale, h * scale);
		},
		downscale: (png, size) => shrink(png, size, size),
		/** Throw unless the icon has transparent corners and a `margin`-pixel empty border, and an opaque centre. */
		check: async (png, size, margin) => {
			const page = await browser.newPage();
			try {
				const bad = await page.evaluate(
					async ([b64, px, m]) => {
						const img = new Image();
						img.src = `data:image/png;base64,${b64}`;
						await img.decode();
						if (img.naturalWidth !== px || img.naturalHeight !== px) return `size ${img.naturalWidth}×${img.naturalHeight}`;
						const c = new OffscreenCanvas(px, px).getContext('2d');
						c.drawImage(img, 0, 0);
						const a = c.getImageData(0, 0, px, px).data;
						const at = (x, y) => a[(y * px + x) * 4 + 3];
						for (let i = 0; i < px; i++)
							for (let j = 0; j < m; j++) if (at(i, j) > 8 || at(i, px - 1 - j) > 8 || at(j, i) > 8 || at(px - 1 - j, i) > 8) return `opaque pixel in the margin at ${i},${j}`;
						if (at(px >> 1, px >> 1) < 250) return 'centre is not opaque';
						return null;
					},
					[png.toString('base64'), size, margin]
				);
				if (bad) throw new Error(`icon ${size}px: ${bad}`);
			} finally {
				await page.close();
			}
		},
		close: async () => {
			await browser.close();
			rmSync(work, { recursive: true, force: true });
		}
	};
}
