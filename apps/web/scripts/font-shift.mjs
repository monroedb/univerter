#!/usr/bin/env node
// font-shift: layout shift caused by the web fonts arriving late, on every page in the build's sitemap.
// Serves the production build (serve-build.mjs), delays every .woff2 response, and sums layout shifts the way
// Lighthouse's CLS does (largest session window: gaps under 1 s, windows up to 5 s). The fallback faces in
// packages/ui/src/styles/fonts-fallback.css keep this low; run it after changing fonts, type tokens or page text.
//
//   node apps/web/scripts/font-shift.mjs [build-dir | https://site] [--delay 700] [--max 0.1] [--port 4433] [--top 3] [path ...]
//
// Two viewports: 1350x940 (Lighthouse desktop) and 412x823 mobile with touch (Lighthouse mobile). Exits non-zero
// when any page reaches --max. Needs a fresh build (npm run build -w @univerter/web) or a site URL, and Google Chrome.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name, fallback) => {
	const i = args.indexOf(name);
	return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const positional = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
const site = positional.find((p) => /^https?:/.test(p))?.replace(/\/$/, '');
const dirArg = positional.find((p) => existsSync(join(resolve(p), 'sitemap.xml')));
const root = dirArg ? resolve(dirArg) : join(WEB, 'build');
const delay = Number(opt('--delay', '700'));
const max = Number(opt('--max', '0.1'));
const port = Number(opt('--port', '4433'));
const top = Number(opt('--top', '3'));
const base = site ?? `http://localhost:${port}`;

const sitemap = site ? await (await fetch(`${site}/sitemap.xml`)).text() : readFileSync(join(root, 'sitemap.xml'), 'utf8');
const fromSitemap = [...sitemap.matchAll(/<loc>https?:\/\/[^/]+(\/[^<]*)<\/loc>/g)].map((m) => m[1]);
const paths = positional.filter((p) => p.startsWith('/') && p !== dirArg);
const PAGES = paths.length ? paths : fromSitemap;

const VIEWPORTS = {
	desktop: { viewport: { width: 1350, height: 940 } },
	mobile: { viewport: { width: 412, height: 823 }, deviceScaleFactor: 1.75, isMobile: true, hasTouch: true }
};

async function startServer() {
	const proc = spawn(process.execPath, ['scripts/serve-build.mjs', root, '--port', String(port)], { cwd: WEB, stdio: 'ignore' });
	for (let i = 0; i < 100; i++) {
		try {
			if ((await fetch(`${base}/`)).ok) return proc;
		} catch {
			/* not up yet */
		}
		await new Promise((r) => setTimeout(r, 100));
	}
	proc.kill();
	throw new Error(`serve-build did not start on port ${port}`);
}

// Runs in the page before any script: keep every layout-shift entry with the nodes that moved.
function observe() {
	const name = (n) => {
		if (!n) return '?';
		if (n.nodeType === 3) return `"${n.textContent.trim().slice(0, 24)}"`;
		const cls = typeof n.className === 'string' && n.className ? '.' + n.className.trim().split(/\s+/)[0] : '';
		return n.nodeName.toLowerCase() + cls;
	};
	window.__shifts = [];
	new PerformanceObserver((list) => {
		for (const e of list.getEntries()) {
			if (e.hadRecentInput) continue;
			window.__shifts.push({ t: e.startTime, v: e.value, nodes: e.sources.map((s) => name(s.node)) });
		}
	}).observe({ type: 'layout-shift', buffered: true });
}

// Lighthouse CLS: the largest session window (shifts less than 1 s apart, window at most 5 s long).
function cls(shifts) {
	let best = 0, sum = 0, start = -Infinity, last = -Infinity;
	for (const s of shifts) {
		if (s.t - last >= 1000 || s.t - start >= 5000) {
			sum = 0;
			start = s.t;
		}
		sum += s.v;
		last = s.t;
		best = Math.max(best, sum);
	}
	return best;
}

async function measure(ctx, path) {
	const page = await ctx.newPage();
	await page.route('**/*.woff2', async (route) => {
		await new Promise((r) => setTimeout(r, delay));
		await route.continue();
	});
	await page.goto(base + path, { waitUntil: 'load' });
	await page.evaluate(() => document.fonts.ready);
	await page.waitForTimeout(400);
	const shifts = await page.evaluate(() => window.__shifts);
	await page.close();
	const nodes = new Map();
	for (const s of shifts) for (const n of s.nodes) nodes.set(n, (nodes.get(n) ?? 0) + s.v);
	const worst = [...nodes].sort((a, b) => b[1] - a[1]).slice(0, top).map(([n]) => n);
	return { cls: cls(shifts), worst };
}

const server = site ? null : await startServer();
const browser = await chromium.launch({ channel: 'chrome' });
const results = [];
try {
	for (const [vp, options] of Object.entries(VIEWPORTS)) {
		// No service worker: it would serve the fonts from its cache and skip the delay.
		const ctx = await browser.newContext({ ...options, serviceWorkers: 'block', reducedMotion: 'reduce' });
		await ctx.addInitScript(observe);
		const queue = [...PAGES];
		await Promise.all(
			Array.from({ length: 4 }, async () => {
				for (let path; (path = queue.shift()); ) results.push({ vp, path, ...(await measure(ctx, path)) });
			})
		);
		await ctx.close();
	}
} finally {
	await browser.close();
	server?.kill();
}

const by = (vp) => results.filter((r) => r.vp === vp).sort((a, b) => b.cls - a.cls);
let failed = 0;
for (const vp of Object.keys(VIEWPORTS)) {
	const rows = by(vp);
	const over = rows.filter((r) => r.cls >= max);
	failed += over.length;
	const mean = rows.reduce((s, r) => s + r.cls, 0) / rows.length;
	console.log(`\n${vp}: ${rows.length} pages, ${delay} ms font delay. Max ${rows[0].cls.toFixed(3)}, mean ${mean.toFixed(3)}, ${over.length} at or over ${max}`);
	for (const r of rows.slice(0, 8)) console.log(`  ${r.cls.toFixed(3)}  ${r.path.padEnd(40)} ${r.worst.join(', ')}`);
}
process.exit(failed ? 1 : 0);
