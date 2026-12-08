/**
 * Budgets, Chrome only: the app shell (D9, ≤ 150 KB gzipped before the first interaction, no engine loaded) via
 * scripts/shell-size.mjs, and Lighthouse (performance ≥ 95, accessibility = 100, mobile + desktop) via
 * scripts/lighthouse.mjs when UNIVERTER_LIGHTHOUSE=1 (about a minute). Both scripts start their own serve-build.mjs on
 * the current build and print a table; they also run standalone.
 */
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

const WEB = resolve(import.meta.dirname, '..');
const run = (script: string, args: string[] = []) =>
	execFileSync(process.execPath, [`scripts/${script}`, ...args], { cwd: WEB, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 600_000 });

test.beforeEach(({ browserName }) => test.skip(browserName !== 'chromium', 'budgets are measured in Chrome'));

test('app shell ≤ 150 KB gzipped on every key page, and no engine loads before interaction', () => {
	const results = JSON.parse(run('shell-size.mjs', ['--json'])) as { path: string; shell: number; engine: number; font: number }[];
	for (const r of results) {
		console.log(`${r.path}: shell ${(r.shell / 1024).toFixed(1)} KB, fonts ${(r.font / 1024).toFixed(1)} KB`);
		expect(r.shell, `${r.path} shell bytes`).toBeLessThanOrEqual(150 * 1024);
		expect(r.engine, `${r.path} engine bytes before interaction`).toBe(0);
	}
});

test('Lighthouse: performance ≥ 95 and accessibility = 100 (mobile + desktop)', () => {
	test.skip(!process.env.UNIVERTER_LIGHTHOUSE, 'set UNIVERTER_LIGHTHOUSE=1 (or run node scripts/lighthouse.mjs)');
	test.setTimeout(600_000);
	console.log(run('lighthouse.mjs')); // exits non-zero (and throws here) when a page is under budget
});
