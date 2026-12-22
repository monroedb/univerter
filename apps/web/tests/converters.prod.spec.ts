/**
 * Every converter route, end to end, on the production build served like the real host (serve-build.mjs:
 * static/_headers, strict worker CSP, gzip), in Chrome, Firefox and WebKit. For each /convert/<slug>/ page: add the
 * route's fixture, check the page defaulted the row to its converter, convert with default options, download the
 * result and validate it for real (tests/lib/validate.ts). Zero requests to other origins and no non-GET requests.
 *
 * A conversion a browser can't do must say so on the row ("Not supported in this browser" / "Needs fallback engine")
 * and be listed in KNOWN_UNSUPPORTED; anything else that doesn't produce a valid file fails. Every outcome is
 * appended to test-results/matrix/<project>.jsonl; `node scripts/browser-matrix.mjs` turns those into
 * docs/browser-support.md.
 */
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { addFiles, openBatch, probed, row, settled, watchNetwork } from './helpers';
import { CASES, EXTRA_CASES, fixture, KNOWN_UNSUPPORTED, registry } from './lib/cases';
import { validateOutput } from './lib/validate';

/** Any of the readable failure sentences from @univerter/core's ERROR_MESSAGES. */
const READABLE = /isn't available yet\.|went wrong while converting|looks damaged|password-protected|can't be converted|ran out of memory|too large|took too long|stopped unexpectedly|can't|isn't supported|not supported/i;

type Outcome = 'pass' | 'clear-error' | 'unsupported' | 'fail' | 'no-fixture' | 'deferred';

function record(slug: string, converter: string, outcome: Outcome, detail: string, ms: number): void {
	const info = test.info();
	const dir = join(info.project.outputDir, 'matrix');
	mkdirSync(dir, { recursive: true });
	appendFileSync(join(dir, `${info.project.name}.jsonl`), JSON.stringify({ slug, converter, outcome, detail, ms }) + '\n');
}

async function statusText(page: Page, name: string): Promise<string> {
	// Rows use content-visibility: auto, and WebKit gives an empty innerText for a row it hasn't painted (below the
	// fold). Playwright's scrollIntoViewIfNeeded doesn't move such a row in WebKit, so scroll with the DOM and let a
	// frame paint before reading.
	const cell = row(page, name).locator('.c-status');
	await cell.evaluate(
		(el) =>
			new Promise((done) => {
				el.scrollIntoView({ block: 'center' });
				requestAnimationFrame(() => requestAnimationFrame(done));
			})
	);
	return (await cell.innerText()).replace(/\s+/g, ' ').trim();
}

test.describe.configure({ mode: 'parallel' });

test('the converter list matches the built app (sitemap) and nothing is hidden or dev-only', async ({ request }) => {
	const xml = await (await request.get('/sitemap.xml')).text();
	const built = [...xml.matchAll(/<loc>[^<]*\/convert\/([^/<]+)\/<\/loc>/g)].map((m) => m[1]!).sort();
	expect(built).toEqual(CASES.map((c) => c.route.slug).sort());
	for (const c of CASES) expect(c.spec.hidden, c.spec.id).toBeFalsy();
	// Every converter has at least one route here (so none is untested).
	expect(new Set(CASES.map((c) => c.spec.id))).toEqual(new Set(registry.all().map((s) => s.id)));
});

for (const c of [...CASES, ...EXTRA_CASES]) {
	test(`${c.id} (${c.spec.id})`, async ({ page, context }, info) => {
		const started = Date.now();
		if (c.deferred) {
			record(c.id, c.spec.id, 'deferred', 'browser QA deferred for this converter (tests/lib/cases.ts DEFERRED)', 0);
			test.skip(true, 'browser QA deferred for this converter (tests/lib/cases.ts DEFERRED)');
		}
		if (!c.fixture) {
			record(c.id, c.spec.id, 'no-fixture', `no fixture for .${c.route.from}`, 0);
			throw new Error(`No fixture for input format "${c.route.from}": add one to FIXTURES in tests/lib/cases.ts`);
		}
		test.setTimeout(c.spec.category === 'video' ? 180_000 : 120_000);
		const known = KNOWN_UNSUPPORTED[info.project.name]?.[c.id];
		const network = watchNetwork(context);
		const file = fixture(c.fixture);
		const name = file.split('/').pop()!;

		await openBatch(page, `/convert/${c.route.slug}/`);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(c.route.title);
		await addFiles(page, [file]);
		await expect(row(page, name)).toBeVisible();
		await expect(page.getByLabel(`Convert ${name} to`), 'the tool page defaults the row to its converter').toHaveValue(c.spec.id);
		await probed(page);

		let status = (await row(page, name).getAttribute('data-status'))!;
		if (status === 'queued') {
			await page.getByRole('button', { name: 'Convert all' }).click();
			await settled(page, c.spec.category === 'video' ? 150_000 : 90_000);
			status = (await row(page, name).getAttribute('data-status'))!;
		}
		const message = await statusText(page, name);
		const ms = Date.now() - started;

		if (c.mustFail) {
			// Unusable input: fails (or is refused up front) on its row with a readable, specific reason. Never "done".
			expect(status, message).not.toBe('done');
			expect(['failed', 'unsupported']).toContain(status);
			expect(message).toMatch(c.mustFail);
			record(c.id, c.spec.id, 'clear-error', `${status}: ${message}`, ms);
			expect(network).toEqual([]);
			return;
		}

		if (status !== 'done') {
			// Never silent: the row must carry a readable sentence.
			expect(message, 'a row that did not convert explains why').toMatch(READABLE);
			const outcome: Outcome = status === 'unsupported' || status === 'needs-fallback' ? 'unsupported' : 'fail';
			record(c.id, c.spec.id, outcome, `${status}: ${message}`, ms);
			if (known && outcome === 'unsupported') {
				expect(message).toMatch(known);
				expect(network).toEqual([]);
				return;
			}
			throw new Error(`${c.id} ended "${status}": ${message}`);
		}

		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: `Download ${name}`, exact: true }).click()
		]);
		const out = { name: download.suggestedFilename(), bytes: new Uint8Array(readFileSync((await download.path())!)) };
		try {
			const detail = await validateOutput(c, out);
			record(c.id, c.spec.id, 'pass', detail, ms);
			if (known) console.log(`NOTE ${info.project.name}: ${c.id} is listed as unsupported but converted fine; remove it from KNOWN_UNSUPPORTED`);
		} catch (err) {
			record(c.id, c.spec.id, 'fail', `invalid output ${out.name}: ${(err as Error).message.split('\n')[0]}`, ms);
			throw err;
		}
		expect(network, 'no request to another origin, no non-GET request').toEqual([]);
	});
}
