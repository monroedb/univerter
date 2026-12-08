/**
 * Opt-in stress run of your own PDFs from fixtures/pdf/local/ in one batch (UNIVERTER_STRESS=1; skipped when the folder
 * holds no PDFs). Each repeat is a fresh browser profile (first visit: the service worker installs while files
 * convert), then the one-click OCR re-run on every row that offers it. Every 200 ms it samples each row's status, percent and stage label, and records per file the
 * longest time without any progress change, and, for anything still busy at the limit, which file and which stage.
 * One JSON line per run goes to $UNIVERTER_STRESS_OUT (default: the test's output dir). It never fails on slowness,
 * only on a stuck row, so `--repeat-each` gives a stall rate.
 *
 *   UNIVERTER_STRESS=1 UNIVERTER_STRESS_OUT=/tmp/stress.jsonl npx playwright test local-stress --project=prod-firefox --repeat-each=25
 */
import { appendFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { addFiles, openBatch, probed, rows } from './helpers';
import { LOCAL_PDFS, localPdfsPresent, OCR_OFFER } from './lib/local-corpus';

interface Seen {
	sig: string;
	t: number;
	status: string;
	label: string;
	pct: string | null;
}
interface Stuck {
	file: string;
	status: string;
	label: string;
	pct: string | null;
	idleMs: number;
}
interface Phase {
	phase: string;
	ms: number;
	/** Longest time between two visible changes of a converting row, per file. */
	maxGapMs: Record<string, number>;
	/** The stage label and percent shown during that longest silence, per file. */
	gapAt: Record<string, string>;
	/** Time from "converting" to the first visible progress (engine load), per file. */
	firstProgressMs: Record<string, number>;
	stuck: Stuck[];
	statuses: Record<string, string>;
	/** Files the stall watchdog restarted ("No response, restarting…" seen). */
	restarted: string[];
	/** Row warnings at the end (e.g. "OCR could not start …"), per file. */
	notes: Record<string, string[]>;
}

const BUSY = new Set(['queued', 'probing', 'converting']);

async function sample(page: Page) {
	return page.$$eval('[role="row"][data-status]', (rs) =>
		rs.map((r) => ({
			file: r.querySelector('[title]')?.getAttribute('title') ?? '',
			status: r.getAttribute('data-status') ?? '',
			pct: r.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow') ?? null,
			label: (r.querySelector('.reason')?.textContent ?? '').trim(),
			notes: [...r.querySelectorAll('ul.notes li')].map((li) => (li.textContent ?? '').trim())
		}))
	);
}

/** Sample until no row is busy, or until `limitMs`; a row still busy then is "stuck". */
async function watch(page: Page, phase: string, limitMs: number): Promise<Phase> {
	const start = Date.now();
	const last = new Map<string, Seen>();
	const startedAt = new Map<string, number>();
	const gaps: Record<string, number> = {};
	const gapAt: Record<string, string> = {};
	const first: Record<string, number> = {};
	let stuck: Stuck[] = [];
	const restarted = new Set<string>();
	for (;;) {
		const now = Date.now();
		const rs = await sample(page);
		for (const r of rs) {
			if (r.label.startsWith('No response')) restarted.add(r.file);
			const sig = `${r.status}|${r.pct}|${r.label}`;
			const prev = last.get(r.file);
			if (r.status === 'converting' && !startedAt.has(r.file)) startedAt.set(r.file, now);
			if (!prev || prev.sig !== sig) {
				if (prev?.status === 'converting' && now - prev.t > (gaps[r.file] ?? 0)) {
					gaps[r.file] = now - prev.t;
					gapAt[r.file] = `${prev.pct ?? '-'}% ${prev.label}`;
				}
				// A restart shows briefly as "No response, restarting…", or as progress going backwards / back to queued.
				if (prev?.status === 'converting' && (r.status === 'queued' || (r.pct !== null && prev.pct !== null && Number(r.pct) < Number(prev.pct))))
					restarted.add(r.file);
				if (r.status === 'converting' && (r.pct !== null || r.label) && first[r.file] === undefined && startedAt.has(r.file))
					first[r.file] = now - startedAt.get(r.file)!;
				last.set(r.file, { sig, t: now, status: r.status, label: r.label, pct: r.pct });
			}
		}
		const busy = rs.filter((r) => BUSY.has(r.status));
		if (!busy.length) break;
		if (now - start > limitMs) {
			stuck = busy.map((r) => ({ file: r.file, status: r.status, label: r.label, pct: r.pct, idleMs: now - (last.get(r.file)?.t ?? start) }));
			break;
		}
		await page.waitForTimeout(200);
	}
	const end = await sample(page);
	const statuses = Object.fromEntries(end.map((r) => [r.file, r.status]));
	const notes = Object.fromEntries(end.filter((r) => r.notes.length).map((r) => [r.file, r.notes]));
	return { phase, ms: Date.now() - start, maxGapMs: gaps, gapAt, firstProgressMs: first, stuck, statuses, restarted: [...restarted], notes };
}

test('stress: your local PDFs in one batch + OCR re-runs, progress gaps and stalls', async ({ page, browserName }, info) => {
	test.skip(!process.env.UNIVERTER_STRESS, 'opt-in: UNIVERTER_STRESS=1');
	test.skip(!localPdfsPresent(), 'no PDFs in fixtures/pdf/local/');
	test.setTimeout(900_000);
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
	page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
	const phases: Phase[] = [];
	await openBatch(page);
	await addFiles(page, LOCAL_PDFS);
	await expect(rows(page)).toHaveCount(LOCAL_PDFS.length);
	await probed(page);
	await page.getByRole('button', { name: 'Convert all' }).click();
	phases.push(await watch(page, 'convert', 240_000));
	const offers = page.getByRole('button', { name: OCR_OFFER });
	for (let i = 0; (await offers.count()) > 0 && i < LOCAL_PDFS.length; i++) {
		if (phases.some((p) => p.stuck.length)) break;
		await offers.first().click();
		phases.push(await watch(page, `ocr-${i + 1}`, 180_000));
	}
	const line = { browser: browserName, project: info.project.name, run: info.repeatEachIndex, at: new Date().toISOString(), phases, errors };
	appendFileSync(process.env.UNIVERTER_STRESS_OUT ?? info.outputPath('stress.jsonl'), JSON.stringify(line) + '\n');
	const stuck = phases.flatMap((p) => p.stuck.map((s) => ({ phase: p.phase, ...s })));
	expect(stuck, 'rows still busy at the limit').toEqual([]);
});
