#!/usr/bin/env node
// Shell budget (D9), measured the way a user gets it: load each page in headless Chrome from serve-build.mjs (gzip,
// real headers), wait until the network is idle (everything loaded before the first interaction, including idle-time
// lazy chunks), and add up the bytes on the wire per kind. The service worker is blocked so its background precache
// isn't counted; engines (/engines/**, worker chunks) never load before interaction, and are listed if they do.
//
//   node scripts/shell-size.mjs [--port 4432] [--json] [path ...]
//
// Fails (exit 1) when HTML + JS + CSS for any page is over 150 KB gzipped. Fonts are reported against D8's 80 KB
// first-paint target (warning only). Needs a fresh build. Complements measure-shell.mjs (static: parses the HTML).
import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name, fallback) => {
	const i = args.indexOf(name);
	return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const port = Number(opt('--port', '4432'));
const asJson = args.includes('--json');
const positional = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
const PAGES = positional.length ? positional : ['/', '/convert/png-to-jpg/', '/convert/pdf-to-markdown/', '/images/', '/privacy/'];
const BUDGET = 150 * 1024;
const FONT_TARGET = 80 * 1024;

async function startServer() {
	const proc = spawn(process.execPath, ['scripts/serve-build.mjs', 'build', '--port', String(port)], { cwd: WEB, stdio: 'ignore' });
	for (let i = 0; i < 100; i++) {
		try {
			if ((await fetch(`http://localhost:${port}/`)).ok) return proc;
		} catch {
			/* not up yet */
		}
		await new Promise((r) => setTimeout(r, 100));
	}
	proc.kill();
	throw new Error(`serve-build did not start on port ${port}`);
}

function kindOf(url, type) {
	const p = new URL(url).pathname;
	if (p.startsWith('/engines/') || p.includes('/_app/immutable/workers/')) return 'engine';
	if (/\.woff2?$/.test(p)) return 'font';
	if (type === 'document' || p.endsWith('.html') || p.endsWith('/')) return 'html';
	if (/\.m?js$/.test(p)) return 'js';
	if (p.endsWith('.css')) return 'css';
	return 'other';
}

const server = await startServer();
const browser = await chromium.launch({ channel: 'chrome' });
const results = [];
try {
	for (const path of PAGES) {
		const context = await browser.newContext({ serviceWorkers: 'block' });
		const page = await context.newPage();
		const requests = [];
		page.on('requestfinished', (r) => requests.push(r));
		await page.goto(`http://localhost:${port}${path}`, { waitUntil: 'networkidle' });
		await page.waitForTimeout(500); // idle callbacks that start lazy chunks
		const totals = { html: 0, js: 0, css: 0, font: 0, engine: 0, other: 0 };
		const files = [];
		for (const r of requests) {
			const sizes = await r.sizes();
			const kind = kindOf(r.url(), r.resourceType());
			totals[kind] += sizes.responseBodySize;
			files.push({ kind, path: new URL(r.url()).pathname, bytes: sizes.responseBodySize });
		}
		const shell = totals.html + totals.js + totals.css;
		results.push({ path, ...totals, shell, requests: requests.length, ok: shell <= BUDGET && totals.engine === 0, files });
		await context.close();
	}
} finally {
	await browser.close();
	server.kill();
}

if (asJson) console.log(JSON.stringify(results, null, 2));
else {
	const kb = (n) => `${(n / 1024).toFixed(1)} KB`.padStart(9);
	console.log(`${'Page'.padEnd(28)} ${'HTML'.padStart(9)} ${'JS'.padStart(9)} ${'CSS'.padStart(9)} ${'Shell'.padStart(9)} ${'Fonts'.padStart(9)} ${'Other'.padStart(9)}  Requests`);
	for (const r of results) {
		console.log(
			`${r.path.padEnd(28)} ${kb(r.html)} ${kb(r.js)} ${kb(r.css)} ${kb(r.shell)} ${kb(r.font)} ${kb(r.other)}  ${r.requests}${r.shell > BUDGET ? '  OVER BUDGET' : ''}${r.engine ? `  ENGINE LOADED (${kb(r.engine)})` : ''}${r.font > FONT_TARGET ? '  fonts over the 80 KB target' : ''}`
		);
	}
	console.log(`\nShell = HTML + JS + CSS, gzipped on the wire, budget ${BUDGET / 1024} KB (D9). Fonts target ${FONT_TARGET / 1024} KB (D8).`);
}
process.exit(results.every((r) => r.ok) ? 0 : 1);
