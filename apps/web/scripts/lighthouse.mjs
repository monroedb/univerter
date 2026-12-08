#!/usr/bin/env node
// Lighthouse budget (D12): performance ≥ 95 and accessibility = 100 on the key pages, with the
// mobile (default) and desktop presets, against the production build served like the real host (serve-build.mjs:
// static/_headers, gzip). Prints a table and exits non-zero when any page is under budget.
//
//   node scripts/lighthouse.mjs [--port 4431] [--runs 1] [--json out.json] [path ...]
//
// Needs a fresh build (npm run build -w @univerter/web) and Google Chrome (chrome-launcher finds it; CHROME_PATH
// overrides). Lighthouse is a pinned devDependency; it never runs in the app. --runs N takes the median score.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as chromeLauncher from 'chrome-launcher';
import lighthouse from 'lighthouse';
import desktopConfig from 'lighthouse/core/config/desktop-config.js';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name, fallback) => {
	const i = args.indexOf(name);
	return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const port = Number(opt('--port', '4431'));
const runs = Number(opt('--runs', '1'));
const jsonOut = opt('--json', '');
const positional = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
// No /settings page exists: batch settings live on every tool page.
const PAGES = positional.length ? positional : ['/', '/documents/', '/images/', '/convert/png-to-jpg/', '/convert/pdf-to-markdown/', '/privacy/'];
const PRESETS = { mobile: undefined, desktop: desktopConfig };
const BUDGET = { performance: 95, accessibility: 100 };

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
	throw new Error(`serve-build did not start on port ${port} (is the build there?)`);
}

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

const server = await startServer();
const chrome = await chromeLauncher.launch({ chromeFlags: ['--headless=new', '--no-first-run', '--disable-extensions'] });
const rows = [];
let failed = false;
try {
	for (const path of PAGES) {
		for (const [preset, config] of Object.entries(PRESETS)) {
			const scores = { performance: [], accessibility: [], 'best-practices': [], seo: [] };
			let lhr;
			for (let r = 0; r < runs; r++) {
				const result = await lighthouse(
					`http://localhost:${port}${path}`,
					{ port: chrome.port, output: 'json', logLevel: 'error', onlyCategories: Object.keys(scores) },
					config
				);
				lhr = result.lhr;
				for (const k of Object.keys(scores)) scores[k].push(Math.round((lhr.categories[k]?.score ?? 0) * 100));
			}
			const row = { path, preset, ...Object.fromEntries(Object.entries(scores).map(([k, v]) => [k, median(v)])) };
			// What to fix: failing a11y audits and the biggest perf metrics.
			row.a11yFailures = Object.values(lhr.audits)
				.filter((a) => a.score === 0 && lhr.categories.accessibility.auditRefs.some((ref) => ref.id === a.id && ref.weight > 0))
				.map((a) => a.id);
			row.metrics = Object.fromEntries(
				['first-contentful-paint', 'largest-contentful-paint', 'total-blocking-time', 'cumulative-layout-shift', 'speed-index'].map((id) => [id, lhr.audits[id]?.displayValue])
			);
			row.ok = row.performance >= BUDGET.performance && row.accessibility >= BUDGET.accessibility;
			if (!row.ok) failed = true;
			rows.push(row);
			console.error(`${path} ${preset}: perf ${row.performance} a11y ${row.accessibility}${row.a11yFailures.length ? ` (${row.a11yFailures.join(', ')})` : ''}`);
		}
	}
} finally {
	await chrome.kill();
	server.kill();
}

const pad = (s, n) => String(s).padEnd(n);
console.log(`\n${pad('Page', 30)} ${pad('Preset', 8)} ${pad('Perf', 5)} ${pad('A11y', 5)} ${pad('BP', 5)} ${pad('SEO', 5)} LCP / TBT / CLS`);
for (const r of rows) {
	console.log(
		`${pad(r.path, 30)} ${pad(r.preset, 8)} ${pad(r.performance, 5)} ${pad(r.accessibility, 5)} ${pad(r['best-practices'], 5)} ${pad(r.seo, 5)} ${r.metrics['largest-contentful-paint']} / ${r.metrics['total-blocking-time']} / ${r.metrics['cumulative-layout-shift']}${r.ok ? '' : '  UNDER BUDGET'}`
	);
}
console.log(`\nBudget: performance ≥ ${BUDGET.performance}, accessibility = ${BUDGET.accessibility}. ${failed ? 'FAILED' : 'All pages within budget.'}`);
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(rows, null, 2));
process.exit(failed ? 1 : 0);
