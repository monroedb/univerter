/**
 * Memory / large files (opt-in: UNIVERTER_LARGE=1; Chrome only; inputs generated once into fixtures/large/local/).
 * Each conversion must either complete (output validated) or fail gracefully on its row with a readable reason,
 * and the tab must never crash. The row's pre-start memory warning (if the engine can estimate one) is recorded.
 * While it runs, the test samples the renderer processes' RSS (all Chrome renderer processes of this browser,
 * which includes the engine workers) and the main thread's JS heap (performance.memory). Results go to
 * test-results/large/results.jsonl and the console.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { addFiles, openBatch, probed, row, settled, watchNetwork } from './helpers';
import { imageInfo, mediaInfo, unzip } from './lib/validate';
import { hugeHeaderPng, largeCsv, largePdf, largePng, largeVideo, largeWav, sizeOf } from './lib/large';

test.skip(!process.env.UNIVERTER_LARGE, 'large-file tests are opt-in: UNIVERTER_LARGE=1');

const MB = 1024 * 1024;

/** Total RSS of this browser's renderer processes (pids from CDP SystemInfo, RSS from `ps`; macOS/Linux). */
async function rendererRss(page: Page): Promise<() => Promise<number>> {
	const cdp = await page.context().browser()!.newBrowserCDPSession();
	return async () => {
		const { processInfo } = (await cdp.send('SystemInfo.getProcessInfo')) as { processInfo: { type: string; id: number }[] };
		const pids = processInfo.filter((p) => p.type === 'renderer').map((p) => String(p.id));
		if (!pids.length) return 0;
		let out = '';
		try {
			out = execFileSync('ps', ['-o', 'rss=', '-p', pids.join(',')], { encoding: 'utf8' });
		} catch (e) {
			out = (e as { stdout?: string }).stdout ?? ''; // a pid that just exited makes ps exit 1
		}
		return out.split('\n').reduce((kb, l) => kb + (Number(l.trim()) || 0), 0) * 1024;
	};
}

interface Result {
	name: string;
	input: string;
	inputBytes: number;
	status: string;
	message: string;
	warning: string;
	seconds: number;
	peakRendererRss: number;
	peakMainHeap: number;
	outputBytes?: number;
	check?: string;
}

function save(r: Result): void {
	const dir = join(test.info().project.outputDir, 'large');
	mkdirSync(dir, { recursive: true });
	appendFileSync(join(dir, 'results.jsonl'), JSON.stringify(r) + '\n');
	console.log(
		`${r.name}: ${r.status} in ${r.seconds.toFixed(1)} s, input ${(r.inputBytes / MB).toFixed(0)} MB, peak renderer RSS ${(r.peakRendererRss / MB).toFixed(0)} MB, main heap ${(r.peakMainHeap / MB).toFixed(0)} MB` +
			`${r.outputBytes ? `, output ${(r.outputBytes / MB).toFixed(1)} MB` : ''}${r.warning ? ` | warning: ${r.warning}` : ''}${r.status !== 'done' ? ` | ${r.message}` : ''}`
	);
}

/** Convert one large file on its tool page; returns the row outcome with timing and memory peaks. */
async function runLarge(page: Page, name: string, slug: string, input: string, timeoutMs: number, validate: (bytes: Uint8Array, filename: string) => Promise<string> | string): Promise<Result> {
	let crashed = false;
	page.on('crash', () => (crashed = true));
	const rss = await rendererRss(page);
	await openBatch(page, `/convert/${slug}/`);
	const file = input.split('/').pop()!;
	await addFiles(page, [input]);
	await probed(page);
	const r = row(page, file);
	// What the row says before starting: the engine's probe note (e.g. "Very large image … needs about 2.1 GB") and/or
	// core's memory-risk warning.
	const warning = (await r.locator('.c-status .reason, .c-status .warnline').allInnerTexts()).join(' ').replace(/\s+/g, ' ').trim();
	let peakRss = await rss();
	let peakHeap = 0;
	const started = Date.now();
	const sampler = setInterval(async () => {
		peakRss = Math.max(peakRss, await rss().catch(() => 0));
		const heap = await page.evaluate(() => (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0).catch(() => 0);
		peakHeap = Math.max(peakHeap, heap);
	}, 500);
	let status = (await r.getAttribute('data-status'))!;
	try {
		if (status === 'queued') {
			await page.getByRole('button', { name: 'Convert all' }).click();
			await settled(page, timeoutMs);
			status = (await r.getAttribute('data-status'))!;
		}
	} finally {
		clearInterval(sampler);
	}
	const seconds = (Date.now() - started) / 1000;
	expect(crashed, 'the tab must never crash').toBe(false);
	const message = (await r.locator('.c-status').innerText()).replace(/\s+/g, ' ').trim();
	const result: Result = { name, input: file, inputBytes: sizeOf(input), status, message, warning, seconds, peakRendererRss: peakRss, peakMainHeap: peakHeap };
	if (status === 'done') {
		const [download] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), page.getByRole('button', { name: `Download ${file}`, exact: true }).click()]);
		const bytes = new Uint8Array(readFileSync((await download.path())!));
		result.outputBytes = bytes.length;
		result.check = await validate(bytes, download.suggestedFilename());
	} else {
		// Graceful failure: a readable reason on the row, never silence.
		expect(message).toMatch(/memory|too large|larger than|can't|couldn't|stopped unexpectedly|took too long|damaged/i);
	}
	save(result);
	return result;
}

test('8000 × 8000 PNG → JPG, WebP and AVIF', async ({ page, context }) => {
	test.setTimeout(1_200_000);
	const network = watchNetwork(context);
	const png = largePng(8000);
	for (const to of ['jpg', 'webp', 'avif'] as const) {
		await runLarge(page, `8000×8000 PNG → ${to.toUpperCase()}`, `png-to-${to}`, png, 900_000, (b) => {
			const info = imageInfo(b);
			expect(info).toMatchObject({ format: to, width: 8000, height: 8000 });
			return `${info.format} ${info.width}×${info.height}`;
		});
	}
	expect(network).toEqual([]);
});

test('12000 × 12000 PNG → JPG: memory warning before start, then completes or fails gracefully', async ({ page }) => {
	test.setTimeout(900_000);
	const r = await runLarge(page, '12000×12000 PNG → JPG', 'png-to-jpg', largePng(12000), 800_000, (b) => {
		const info = imageInfo(b);
		expect(info).toMatchObject({ format: 'jpg', width: 12000, height: 12000 });
		return `jpg ${info.width}×${info.height}`;
	});
	expect(r.warning, 'a 144 MP image is warned about before converting').toMatch(/Very large image|memory/i);
});

test('a PNG claiming 40000 × 40000 px is refused from its header, before decoding', async ({ page }) => {
	const r = await runLarge(page, '40000×40000 (header) PNG → JPG', 'png-to-jpg', hugeHeaderPng(40000), 60_000, () => 'unexpected');
	expect(r.status).toBe('unsupported');
	expect(r.message).toMatch(/larger than browsers can decode/);
});

test('30-minute WAV → MP3', async ({ page }) => {
	test.setTimeout(900_000);
	await runLarge(page, '30-min WAV → MP3', 'wav-to-mp3', largeWav(1800), 800_000, async (b) => {
		const info = await mediaInfo(b);
		expect(info.container).toBe('MP3');
		expect(Math.abs(info.duration - 1800)).toBeLessThan(2);
		return `MP3 ${info.duration.toFixed(0)} s`;
	});
});

test('~100 MB CSV → JSON', async ({ page }) => {
	test.setTimeout(900_000);
	await runLarge(page, '100 MB CSV → JSON', 'csv-to-json', largeCsv(100), 800_000, (b) => {
		const rows = JSON.parse(new TextDecoder().decode(b)) as unknown[];
		expect(rows.length).toBeGreaterThan(500_000);
		return `${rows.length} rows`;
	});
});

test('200-page PDF → PNG', async ({ page }) => {
	test.setTimeout(900_000);
	await runLarge(page, '200-page PDF → PNG', 'pdf-to-png', largePdf(200), 800_000, (b, filename) => {
		expect(filename).toMatch(/\.zip$/);
		const entries = Object.keys(unzip(b));
		expect(entries).toHaveLength(200);
		return `${entries.length} PNG pages`;
	});
});

test('300-page PDF → Markdown and → Text', async ({ page }) => {
	test.setTimeout(900_000);
	const input = largePdf(300);
	for (const [slug, ext] of [['pdf-to-markdown', 'md'], ['pdf-to-txt', 'txt']] as const) {
		await runLarge(page, `300-page PDF → ${ext === 'md' ? 'Markdown' : 'Text'}`, slug, input, 800_000, (b, filename) => {
			expect(filename).toBe(`document-300p.${ext}`);
			const text = new TextDecoder().decode(b);
			for (const p of [1, 150, 300]) expect(text).toContain(`Chapter ${p}`);
			expect(text).toContain('Line 30 of page 300');
			if (ext === 'md') expect(text.match(/^#+ Chapter \d+$/gm)?.length).toBe(300);
			return `${(b.length / 1024).toFixed(0)} KB, all 300 chapters`;
		});
	}
});

test('10-minute 1080p MP4 → WebM', async ({ page }) => {
	test.setTimeout(1_800_000);
	const video = largeVideo(600);
	test.skip(!video, 'needs a local ffmpeg to generate the input');
	await runLarge(page, '10-min 1080p MP4 → WebM', 'mp4-to-webm', video!, 1_700_000, async (b) => {
		const info = await mediaInfo(b);
		expect(info.container).toBe('WebM');
		expect(Math.abs(info.duration - 600)).toBeLessThan(2);
		return `WebM ${info.video?.codec} ${info.video?.width}×${info.video?.height}, ${info.duration.toFixed(0)} s`;
	});
});
