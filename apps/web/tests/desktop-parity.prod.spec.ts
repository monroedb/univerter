/**
 * Website half of the desktop parity check (docs/desktop-plan.md, section 9). Runs the scenarios of a self-test
 * manifest (apps/desktop/selftest/*.json) through the website exactly as the app's harness (apps/desktop/src-tauri/
 * src/selftest.js) runs them in the app: add the files, "Convert all", accept OCR offers if asked, then take every
 * result. The website can't save to a folder outside Chromium, so it takes "Download all (.zip)" and unpacks it into
 * <out>/web-<browser>/<scenario>/; scripts/desktop-selftest.mjs compares that with the app's folder file by file.
 * Skips unless UNIVERTER_PARITY_MANIFEST and UNIVERTER_PARITY_OUT are set (scripts/desktop-selftest.mjs sets them).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { addFiles, openBatch, probed, row, rows, settled, watchNetwork } from './helpers';
import { ROOT } from './lib/cases';

const manifestPath = process.env.UNIVERTER_PARITY_MANIFEST;
const out = process.env.UNIVERTER_PARITY_OUT;
interface Scenario {
	name: string;
	files: string[];
	ocr?: 'all' | string[];
}
const scenarios: Scenario[] = manifestPath ? JSON.parse(readFileSync(resolve(ROOT, manifestPath), 'utf8')).scenarios : [];

test.describe('desktop parity: website side', () => {
	test.skip(!manifestPath || !out, 'run through scripts/desktop-selftest.mjs');
	for (const s of scenarios) {
		test(s.name, async ({ page, context, browserName }) => {
			test.setTimeout(45 * 60_000);
			const foreign = watchNetwork(context);
			await openBatch(page);
			await addFiles(page, s.files.map((f) => resolve(ROOT, f)));
			await expect(rows(page)).toHaveCount(s.files.length);
			await probed(page);
			await page.getByRole('button', { name: 'Convert all' }).click();
			await settled(page, 30 * 60_000);
			const names = s.ocr === 'all' ? s.files.map((f) => basename(f)) : (s.ocr ?? []);
			let ocrRuns = 0;
			for (const name of names) {
				const offers = row(page, name).getByRole('button', { name: new RegExp(`OCR.*: ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) });
				while ((await offers.count()) > 0) {
					await offers.first().click();
					ocrRuns++;
					await page.waitForTimeout(500);
					await settled(page, 30 * 60_000);
				}
			}
			if (Array.isArray(s.ocr) && s.ocr.length) expect(ocrRuns).toBeGreaterThanOrEqual(s.ocr.length);
			await expect(page.locator('[data-status="done"]')).toHaveCount(s.files.length);
			const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download all (.zip)' }).click()]);
			const dir = join(out!, `web-${browserName}`, s.name);
			rmSync(dir, { recursive: true, force: true });
			mkdirSync(dir, { recursive: true });
			const zip = `${dir}.zip`;
			await download.saveAs(zip);
			execFileSync('unzip', ['-q', '-o', zip, '-d', dir]);
			rmSync(zip);
			console.log(`${browserName} ${s.name}: ${s.files.length} converted, ${ocrRuns} OCR re-run(s)`);
			expect(foreign).toEqual([]);
		});
	}
});
