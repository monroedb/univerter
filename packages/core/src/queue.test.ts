/**
 * BatchQueue tests with a fake Executor: every job is a deferred the test resolves, rejects or lets the signal
 * cancel, so ordering, cancel, retry and failure isolation are checked deterministically.
 */
import { describe, expect, it } from 'vitest';
import { defineConverter, type OutputFile, type Support } from './converter.ts';
import { ConversionError } from './errors.ts';
import type { Executor, Job, ProbeJob } from './executor.ts';
import { BatchQueue, DEFAULT_STALL, stallLimits, type QueueEvent } from './queue.ts';
import { Registry } from './registry.ts';

const noEngine = async () => ({ convert: async () => [] as OutputFile[] });

const registry = new Registry([
	defineConverter({
		id: 'pdf-to-md',
		label: 'PDF to Markdown',
		description: 'x',
		category: 'documents',
		from: ['pdf'],
		to: 'md',
		options: {
			fields: [
				{
					kind: 'select',
					id: 'ocr',
					label: 'OCR',
					default: 'ask',
					choices: [
						{ value: 'off', label: 'Off' },
						{ value: 'ask', label: 'Ask' },
						{ value: 'always', label: 'Always for picture-of-text slides' }
					]
				}
			]
		},
		engine: noEngine,
		// OCR keeps page bitmaps around: twice the memory.
		estimatePeakMemory: (b, o, from) => (from === 'pdf' ? b * (o.ocr === 'always' ? 12 : 6) : 0)
	}),
	defineConverter({ id: 'pdf-to-txt', label: 'PDF to text', description: 'x', category: 'documents', from: ['pdf'], to: 'txt', options: { fields: [] }, engine: noEngine }),
	defineConverter({
		id: 'png-to-jpg',
		label: 'PNG to JPG',
		description: 'x',
		category: 'images',
		from: ['png'],
		to: 'jpg',
		options: { fields: [{ kind: 'number', id: 'quality', label: 'Quality', default: 80, min: 1, max: 100 }] },
		engine: noEngine
	})
]);

interface FakeJob {
	job: Job;
	resolve(outputs: OutputFile[]): void;
	reject(e: unknown): void;
}

class FakeExecutor implements Executor {
	concurrency: number;
	readonly started: FakeJob[] = [];
	readonly probes: ProbeJob[] = [];
	probeResult: (job: ProbeJob) => Support | Promise<Support> = () => ({ kind: 'native' });

	constructor(concurrency = 2) {
		this.concurrency = concurrency;
	}

	run(job: Job): Promise<OutputFile[]> {
		return new Promise((resolve, reject) => {
			const fake = { job, resolve, reject };
			this.started.push(fake);
			job.signal?.addEventListener('abort', () => reject(new ConversionError('cancelled')), { once: true });
		});
	}

	async probe(job: ProbeJob): Promise<Support> {
		this.probes.push(job);
		return this.probeResult(job);
	}

	dispose(): void {}

	/** The running job for a file name (latest attempt). */
	jobFor(name: string): FakeJob {
		const j = [...this.started].reverse().find((s) => s.job.input.name === name);
		if (!j) throw new Error(`no job for ${name}`);
		return j;
	}
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const file = (name: string, size = 10, type = '') => new File([new Uint8Array(size)], name, { type });
const out = (path: string): OutputFile[] => [{ path, type: 'text/markdown', blob: new Blob(['# hi']) }];

function setup(concurrency = 2, extra: Partial<ConstructorParameters<typeof BatchQueue>[0]> = {}) {
	const executor = new FakeExecutor(concurrency);
	const queue = new BatchQueue({ registry, executor, notifyIntervalMs: 0, deviceMemory: 8 * 1024 ** 3, ...extra });
	const events: QueueEvent[] = [];
	queue.on((e) => events.push(e));
	return { executor, queue, events };
}

const statuses = (q: BatchQueue) => q.snapshot.rows.map((r) => `${r.name}:${r.status}`);

describe('BatchQueue: adding files', () => {
	it('detects formats, picks the first converter by default and probes each row', async () => {
		const { queue, executor } = setup();
		queue.add([{ file: file('a.pdf') }, { file: file('b.png') }, { file: file('notes.xyz') }]);
		await tick();
		const [a, b, c] = queue.snapshot.rows;
		expect(a).toMatchObject({ format: 'pdf', target: 'pdf-to-md', targets: ['pdf-to-md', 'pdf-to-txt'], status: 'queued', support: { kind: 'native' } });
		expect(b).toMatchObject({ format: 'png', target: 'png-to-jpg' });
		expect(c).toMatchObject({ status: 'unsupported', error: { code: 'unknown-format' } });
		expect(executor.probes.map((p) => p.converterId)).toEqual(['pdf-to-md', 'png-to-jpg']);
	});

	it('names a recognised type that nothing converts yet; the generic message is only for truly unknown files', async () => {
		const { queue, executor } = setup();
		queue.add([
			{ file: file('deck.pptx') },
			{ file: file('talk.key') },
			{ file: file('slides.odp') },
			{ file: file('Lecture 3', 10, 'application/vnd.ms-powerpoint') }, // no extension: known by its MIME type
			{ file: file('song.mp3') }, // an app format this registry has no converter for
			{ file: file('notes.xyz') }
		]);
		await tick();
		const error = (name: string) => queue.snapshot.rows.find((r) => r.name === name)?.error;
		// PowerPoint by name, whether or not .pptx later becomes a format of its own (D23 branch).
		expect(error('deck.pptx')).toMatchObject({ code: 'no-converter', message: expect.stringMatching(/^PowerPoint\b.* files aren't supported yet\.$/) });
		expect(error('talk.key')).toMatchObject({ code: 'no-converter', message: "Keynote files aren't supported yet." });
		expect(error('slides.odp')).toMatchObject({ code: 'no-converter', message: "OpenDocument presentation files aren't supported yet." });
		expect(error('Lecture 3')).toMatchObject({ code: 'no-converter', message: expect.stringMatching(/^PowerPoint\b/) });
		expect(error('song.mp3')).toMatchObject({ code: 'no-converter', message: "MP3 files aren't supported yet." });
		expect(error('notes.xyz')).toMatchObject({ code: 'unknown-format', message: "Univerter can't tell what kind of file this is." });
		expect(queue.snapshot.rows.every((r) => r.status === 'unsupported')).toBe(true);
		expect(executor.probes).toEqual([]);
	});

	it('sniffs magic bytes when the name and MIME type say nothing', async () => {
		const { queue } = setup();
		const bytes = new TextEncoder().encode('%PDF-1.7\n');
		queue.add([{ file: new File([bytes], 'scan') }]);
		await tick();
		expect(queue.snapshot.rows[0]).toMatchObject({ format: 'pdf', target: 'pdf-to-md' });
	});

	it('uses a persisted default target and falls back when it is unknown', async () => {
		const { queue } = setup(2, { defaultTarget: (f) => (f === 'pdf' ? 'pdf-to-txt' : 'nope') });
		queue.add([{ file: file('a.pdf') }, { file: file('b.png') }]);
		expect(queue.snapshot.rows.map((r) => r.target)).toEqual(['pdf-to-txt', 'png-to-jpg']);
	});

	it('a preferred target wins for files it accepts, also after sniffing; other files keep their default', async () => {
		const { queue } = setup(2, { defaultTarget: (f) => (f === 'pdf' ? 'pdf-to-md' : undefined) });
		const pdf = new TextEncoder().encode('%PDF-1.7\n');
		queue.add([
			{ file: file('a.pdf'), preferredTarget: 'pdf-to-txt' },
			{ file: file('b.png'), preferredTarget: 'pdf-to-txt' },
			{ file: new File([pdf], 'scan'), preferredTarget: 'pdf-to-txt' },
			{ file: file('c.pdf') }
		]);
		await tick();
		expect(queue.snapshot.rows.map((r) => r.target)).toEqual(['pdf-to-txt', 'png-to-jpg', 'pdf-to-txt', 'pdf-to-md']);
	});

	it('setTargetForFormat changes idle rows, remembers it for new rows and reports it', async () => {
		const saved: string[] = [];
		const { queue } = setup(2, { onDefaultTargetChange: (f, id) => saved.push(`${f}=${id}`) });
		queue.add([{ file: file('a.pdf') }, { file: file('b.pdf') }, { file: file('c.png') }]);
		queue.setTargetForFormat('pdf', 'pdf-to-txt');
		queue.add([{ file: file('d.pdf') }]);
		expect(queue.snapshot.rows.map((r) => r.target)).toEqual(['pdf-to-txt', 'pdf-to-txt', 'png-to-jpg', 'pdf-to-txt']);
		expect(saved).toEqual(['pdf=pdf-to-txt']);
		queue.setTargetForFormat('pdf', 'png-to-jpg'); // not a pdf converter: ignored
		expect(queue.snapshot.rows[0]!.target).toBe('pdf-to-txt');
	});

	it('rememberTarget changes new rows only, never reports, and undefined forgets it', async () => {
		const saved: string[] = [];
		let stored: string | undefined;
		const { queue } = setup(2, { defaultTarget: () => stored, onDefaultTargetChange: (f, id) => saved.push(`${f}=${id}`) });
		queue.add([{ file: file('a.pdf') }]);
		queue.setTargetForFormat('pdf', 'pdf-to-txt');
		queue.rememberTarget('pdf', 'pdf-to-md');
		queue.add([{ file: file('b.pdf') }]);
		queue.rememberTarget('pdf', 'png-to-jpg'); // not a pdf converter: ignored
		queue.add([{ file: file('c.pdf') }]);
		queue.rememberTarget('pdf', undefined); // forgotten: the stored default (none) and then the first converter
		stored = 'pdf-to-txt';
		queue.add([{ file: file('d.pdf') }]);
		expect(queue.snapshot.rows.map((r) => r.target)).toEqual(['pdf-to-txt', 'pdf-to-md', 'pdf-to-md', 'pdf-to-txt']);
		expect(saved).toEqual(['pdf=pdf-to-txt']);
	});

	it('marks rows unsupported when the probe says so, with the readable reason', async () => {
		const { queue, executor } = setup();
		executor.probeResult = (j) => (j.converterId === 'pdf-to-txt' ? { kind: 'unsupported', reason: 'Not supported in this browser.' } : { kind: 'fallback', engineId: 'big', downloadBytes: 12e6 });
		const [id] = queue.add([{ file: file('a.pdf') }]);
		await tick();
		expect(queue.get(id!)).toMatchObject({ status: 'queued', support: { kind: 'fallback', downloadBytes: 12e6 } });
		queue.setTarget(id!, 'pdf-to-txt');
		await tick();
		expect(queue.get(id!)).toMatchObject({ status: 'unsupported', error: { message: 'Not supported in this browser.' } });
		queue.start();
		expect(executor.started).toHaveLength(0);
	});

	it('attaches a memory warning from estimatePeakMemory', () => {
		const { queue } = setup(2, { deviceMemory: 1024 ** 3 });
		queue.add([{ file: file('big.pdf', 100 * 1024 ** 2) }, { file: file('huge.pdf', 300 * 1024 ** 2) }, { file: file('small.pdf') }]);
		const [big, huge, small] = queue.snapshot.rows;
		expect(big!.memory?.risk).toBe('warn');
		expect(huge!.memory?.risk).toBe('likely-fail');
		expect(huge!.memory?.message).toMatch(/probably too large/);
		expect(small!.memory).toBeUndefined();
		queue.setTarget(huge!.id, 'pdf-to-txt'); // no estimate for this converter
		expect(queue.get(huge!.id)!.memory).toBeUndefined();
	});
});

describe('BatchQueue: running', () => {
	it('runs in queue order, never more than the executor concurrency at once', async () => {
		const { queue, executor, events } = setup(2);
		queue.add(['1.pdf', '2.pdf', '3.pdf', '4.pdf'].map((n) => ({ file: file(n) })));
		await tick();
		queue.start();
		expect(executor.started.map((j) => j.job.input.name)).toEqual(['1.pdf', '2.pdf']);
		expect(statuses(queue)).toEqual(['1.pdf:converting', '2.pdf:converting', '3.pdf:queued', '4.pdf:queued']);
		executor.jobFor('2.pdf').resolve(out('2.md'));
		await tick();
		expect(executor.started.map((j) => j.job.input.name)).toEqual(['1.pdf', '2.pdf', '3.pdf']);
		executor.jobFor('1.pdf').resolve(out('1.md'));
		executor.jobFor('3.pdf').resolve(out('3.md'));
		await tick();
		executor.jobFor('4.pdf').resolve(out('4.md'));
		await tick();
		expect(statuses(queue).every((s) => s.endsWith(':done'))).toBe(true);
		expect(events.at(-1)).toEqual({ type: 'batch-finished', done: 4, failed: 0, cancelled: 0 });
		expect(queue.snapshot.rows[0]!.outputs?.[0]?.path).toBe('1.md');
		expect(queue.snapshot.running).toBe(false);
	});

	it('passes the converter options and the input with its folder path', async () => {
		const { queue, executor } = setup(1);
		queue.setOptions('png-to-jpg', { quality: 55, junk: true });
		queue.add([{ file: file('p.png'), relativePath: 'photos/2024/p.png' }]);
		await tick();
		queue.start();
		const { job } = executor.started[0]!;
		expect(job.options).toEqual({ quality: 55 });
		expect(job.input).toMatchObject({ name: 'p.png', format: 'png', relativePath: 'photos/2024/p.png' });
	});

	it('isolates failures: one file failing leaves the rest running and done', async () => {
		const { queue, executor, events } = setup(3);
		queue.add(['a.pdf', 'b.pdf', 'c.pdf'].map((n) => ({ file: file(n) })));
		await tick();
		queue.start();
		executor.jobFor('b.pdf').reject(new ConversionError('password-protected'));
		executor.jobFor('a.pdf').resolve(out('a.md'));
		executor.jobFor('c.pdf').resolve(out('c.md'));
		await tick();
		expect(statuses(queue)).toEqual(['a.pdf:done', 'b.pdf:failed', 'c.pdf:done']);
		expect(queue.snapshot.rows[1]!.error).toEqual({ code: 'password-protected', message: 'This file is password-protected.' });
		expect(events.find((e) => e.type === 'batch-finished')).toEqual({ type: 'batch-finished', done: 2, failed: 1, cancelled: 0 });
	});

	it('turns non-ConversionErrors into a readable internal error', async () => {
		const { queue, executor } = setup(1);
		queue.add([{ file: file('a.pdf') }]);
		await tick();
		queue.start();
		executor.started[0]!.reject(new TypeError('x is undefined'));
		await tick();
		expect(queue.snapshot.rows[0]!.error).toEqual({ code: 'internal', message: 'Something went wrong while converting this file.', detail: 'x is undefined' });
	});

	it('waits for a running probe before starting a row', async () => {
		const { queue, executor } = setup(1);
		let release!: () => void;
		executor.probeResult = () => new Promise((r) => (release = () => r({ kind: 'native' })));
		queue.add([{ file: file('a.pdf') }]);
		expect(queue.snapshot.rows[0]!.status).toBe('probing');
		queue.start();
		expect(executor.started).toHaveLength(0);
		release();
		await tick();
		expect(executor.started).toHaveLength(1);
		expect(queue.snapshot.rows[0]!.status).toBe('converting');
	});

	it('coalesces progress and clamps it', async () => {
		const { queue, executor } = setup(1);
		const seen: (number | undefined)[] = [];
		queue.add([{ file: file('a.pdf') }]);
		await tick();
		queue.subscribe((s) => seen.push(s.rows[0]?.progress));
		queue.start();
		const { job } = executor.started[0]!;
		for (let i = 1; i <= 50; i++) job.onProgress!(i / 40, `step ${i}`);
		await tick();
		expect(queue.snapshot.rows[0]).toMatchObject({ progress: 1, label: 'step 50' });
		expect(seen.length).toBeLessThan(6);
	});
});

describe('BatchQueue: cancel, retry, remove', () => {
	it('cancels a waiting row without running it, and a running row through its signal', async () => {
		const { queue, executor, events } = setup(1);
		const [a, b, c] = queue.add(['a.pdf', 'b.pdf', 'c.pdf'].map((n) => ({ file: file(n) })));
		await tick();
		queue.start();
		queue.cancel(b!); // waiting
		queue.cancel(a!); // running
		expect(executor.started[0]!.job.signal?.aborted).toBe(true);
		await tick();
		expect(statuses(queue)).toEqual(['a.pdf:cancelled', 'b.pdf:cancelled', 'c.pdf:converting']);
		expect(executor.started.map((j) => j.job.input.name)).toEqual(['a.pdf', 'c.pdf']);
		executor.jobFor('c.pdf').resolve(out('c.md'));
		await tick();
		expect(queue.get(c!)!.status).toBe('done');
		expect(events.at(-1)).toEqual({ type: 'batch-finished', done: 1, failed: 0, cancelled: 2 });
	});

	it('cancelAll stops everything that is waiting or running', async () => {
		const { queue, executor } = setup(2);
		queue.add(['a.pdf', 'b.pdf', 'c.pdf', 'd.pdf'].map((n) => ({ file: file(n) })));
		await tick();
		queue.start();
		queue.cancelAll();
		await tick();
		expect(statuses(queue).every((s) => s.endsWith(':cancelled'))).toBe(true);
		expect(executor.started).toHaveLength(2);
		expect(queue.snapshot.running).toBe(false);
	});

	it('retries a failed row as a new attempt at the back of the line', async () => {
		const { queue, executor } = setup(1);
		const [a] = queue.add(['a.pdf', 'b.pdf'].map((n) => ({ file: file(n) })));
		await tick();
		queue.start();
		executor.jobFor('a.pdf').reject(new ConversionError('corrupt-input'));
		await tick();
		queue.retry(a!);
		expect(queue.get(a!)!.status).toBe('queued');
		executor.jobFor('b.pdf').resolve(out('b.md'));
		await tick();
		const second = executor.jobFor('a.pdf');
		expect(second.job.id).toBe(`${a}:2`);
		second.resolve(out('a.md'));
		await tick();
		expect(queue.get(a!)).toMatchObject({ status: 'done', attempts: 2, error: undefined });
	});

	it('retry is ignored for rows that did not fail or get cancelled', async () => {
		const { queue, executor } = setup(1);
		const [a] = queue.add([{ file: file('a.pdf') }]);
		await tick();
		queue.retry(a!);
		expect(executor.started).toHaveLength(0);
	});

	it('remove cancels a running row and drops it; clear empties the queue', async () => {
		const { queue, executor, events } = setup(1);
		const [a, b] = queue.add(['a.pdf', 'b.pdf'].map((n) => ({ file: file(n) })));
		await tick();
		queue.start();
		queue.remove(a!);
		expect(executor.started[0]!.job.signal?.aborted).toBe(true);
		await tick();
		expect(queue.snapshot.rows.map((r) => r.id)).toEqual([b]);
		expect(executor.jobFor('b.pdf')).toBeDefined();
		expect(events.some((e) => e.type === 'row-cancelled' && e.row.id === a)).toBe(false);
		queue.clear();
		await tick();
		expect(queue.snapshot.rows).toEqual([]);
		expect(queue.snapshot.counts.total).toBe(0);
	});

	it('changing a done row target resets it so it can run again', async () => {
		const { queue, executor } = setup(1);
		const [a] = queue.add([{ file: file('a.pdf') }]);
		await tick();
		queue.start();
		executor.started[0]!.resolve(out('a.md'));
		await tick();
		queue.setTarget(a!, 'pdf-to-txt');
		await tick();
		expect(queue.get(a!)).toMatchObject({ status: 'queued', target: 'pdf-to-txt', outputs: undefined });
	});
});

describe('BatchQueue: observation', () => {
	it('works as a Svelte store and keeps unchanged row objects stable', async () => {
		const { queue, executor } = setup(1);
		const snaps: number[] = [];
		const stop = queue.subscribe((s) => snaps.push(s.rows.length));
		expect(snaps).toEqual([0]);
		queue.add([{ file: file('a.pdf') }, { file: file('b.pdf') }]);
		await tick();
		expect(snaps.at(-1)).toBe(2);
		const before = queue.snapshot.rows;
		queue.start();
		expect(queue.snapshot.rows[1]).toBe(before[1]); // b untouched
		expect(queue.snapshot.rows[0]).not.toBe(before[0]);
		expect(queue.snapshot.counts).toMatchObject({ total: 2, converting: 1, queued: 1, pending: 2 });
		stop();
		executor.started[0]!.resolve(out('a.md'));
		await tick();
		expect(snaps.at(-1)).toBe(2);
	});

	it('handles 500 files quickly', async () => {
		const { queue } = setup(4, { probe: false });
		const t0 = performance.now();
		queue.add(Array.from({ length: 500 }, (_, i) => ({ file: file(`f${i}.pdf`) })));
		queue.start();
		queue.flush();
		expect(queue.snapshot.counts.converting).toBe(4);
		expect(performance.now() - t0).toBeLessThan(500);
	});
});

describe('BatchQueue: row-only overrides and rerun', () => {
	const sug = (path: string): OutputFile[] => [
		{ path, type: 'text/markdown', blob: new Blob(['# hi']), primary: true, suggestions: [{ id: 'ocr', message: '4 slides are pictures of text.', actionLabel: 'Read 4 slides with OCR', options: { ocr: 'always' } }] }
	];

	it('reruns a done row with overrides, for that row only', async () => {
		const { queue, executor, events } = setup(2);
		const [a, b] = queue.add([{ file: file('a.pdf') }, { file: file('b.pdf') }]);
		await tick();
		queue.start();
		executor.jobFor('a.pdf').resolve(sug('a.md'));
		executor.jobFor('b.pdf').resolve(out('b.md'));
		await tick();
		expect(queue.get(a!)!.outputs![0]!.suggestions![0]!.options).toEqual({ ocr: 'always' });

		queue.rerun(a!, { ocr: 'always' });
		expect(queue.get(a!)).toMatchObject({ status: 'probing', outputs: undefined, optionOverrides: { ocr: 'always' } });
		await tick();
		const second = executor.jobFor('a.pdf');
		expect(second.job.id).toBe(`${a}:2`);
		expect(second.job.options).toEqual({ ocr: 'always' });
		expect(executor.probes.at(-1)!.options).toEqual({ ocr: 'always' });
		expect(queue.rowOptions(a!)).toEqual({ ocr: 'always' });
		// Nobody else sees it: the converter's options, the other row and rows added later keep the default.
		expect(queue.optionsFor('pdf-to-md')).toEqual({ ocr: 'ask' });
		expect(queue.rowOptions(b!)).toEqual({ ocr: 'ask' });
		const [c] = queue.add([{ file: file('c.pdf') }]);
		await tick();
		queue.start([c!]);
		expect(executor.jobFor('c.pdf').job.options).toEqual({ ocr: 'ask' });

		second.resolve(out('a2.md'));
		executor.jobFor('c.pdf').resolve(out('c.md'));
		await tick();
		expect(queue.get(a!)).toMatchObject({ status: 'done', attempts: 2 });
		expect(queue.get(a!)!.outputs![0]!.path).toBe('a2.md');
		expect(events.filter((e) => e.type === 'row-cancelled')).toHaveLength(0);
	});

	it("a suggestion's override never leaks into saved settings", async () => {
		const saved: Record<string, Record<string, unknown>> = { 'pdf-to-md': { ocr: 'off' } };
		const persisted: unknown[] = [];
		const { queue, executor } = setup(1, { initialOptions: (id) => saved[id] });
		const [a] = queue.add([{ file: file('a.pdf') }]);
		await tick();
		queue.start();
		executor.jobFor('a.pdf').resolve(sug('a.md'));
		await tick();
		queue.rerun(a!, queue.get(a!)!.outputs![0]!.suggestions![0]!.options);
		await tick();
		expect(executor.jobFor('a.pdf').job.options).toEqual({ ocr: 'always' });
		// What the options panel shows and what the app would persist on the next change: still the saved value.
		expect(queue.optionsFor('pdf-to-md')).toEqual({ ocr: 'off' });
		persisted.push(queue.setOptions('pdf-to-md', { ...queue.optionsFor('pdf-to-md') }));
		expect(persisted).toEqual([{ ocr: 'off' }]);
		expect(saved).toEqual({ 'pdf-to-md': { ocr: 'off' } });
		// The row keeps its own override after a change to the converter's options.
		expect(queue.rowOptions(a!)).toEqual({ ocr: 'always' });
	});

	it('rerun on a running row cancels it and runs again, without a cancelled event or an early batch-finished', async () => {
		const { queue, executor, events } = setup(1);
		const [a] = queue.add([{ file: file('a.pdf') }]);
		await tick();
		queue.start();
		const first = executor.jobFor('a.pdf');
		queue.rerun(a!, { ocr: 'off' });
		expect(first.job.signal?.aborted).toBe(true);
		await tick();
		const second = executor.jobFor('a.pdf');
		expect(second).not.toBe(first);
		expect(second.job.options).toEqual({ ocr: 'off' });
		expect(events.some((e) => e.type === 'row-cancelled' || e.type === 'batch-finished')).toBe(false);
		second.resolve(out('a.md'));
		await tick();
		expect(queue.get(a!)!.status).toBe('done');
		expect(events.filter((e) => e.type === 'batch-finished')).toEqual([{ type: 'batch-finished', done: 1, failed: 0, cancelled: 0 }]);
	});

	it('cancel after a rerun of a running row really cancels', async () => {
		const { queue, executor } = setup(1);
		const [a] = queue.add([{ file: file('a.pdf') }]);
		await tick();
		queue.start();
		queue.rerun(a!, { ocr: 'off' });
		queue.cancel(a!);
		await tick();
		expect(queue.get(a!)!.status).toBe('cancelled');
		expect(executor.started).toHaveLength(1);
	});

	it('drops overrides the converter does not know, merges repeated reruns, and clears them on a new target', async () => {
		const { queue, executor } = setup(1);
		const [a] = queue.add([{ file: file('a.pdf') }]);
		await tick();
		queue.rerun(a!, { nope: 1, ocr: 'always' });
		expect(queue.get(a!)!.optionOverrides).toEqual({ ocr: 'always' });
		await tick();
		executor.jobFor('a.pdf').resolve(out('a.md'));
		await tick();
		queue.rerun(a!, { ocr: 'banana' }); // invalid value: resolved back to the converter's option
		await tick();
		expect(executor.jobFor('a.pdf').job.options).toEqual({ ocr: 'ask' });
		executor.jobFor('a.pdf').resolve(out('a.md'));
		await tick();
		queue.setTarget(a!, 'pdf-to-txt');
		expect(queue.get(a!)!.optionOverrides).toBeUndefined();
	});

	it('a waiting row picks the overrides up when it starts', async () => {
		const { queue, executor } = setup(1);
		const [, b] = queue.add([{ file: file('a.pdf') }, { file: file('b.pdf') }]);
		await tick();
		queue.start();
		queue.rerun(b!, { ocr: 'off' });
		expect(queue.get(b!)!.status).toBe('queued');
		executor.jobFor('a.pdf').resolve(out('a.md'));
		await tick();
		expect(executor.jobFor('b.pdf').job.options).toEqual({ ocr: 'off' });
		expect(executor.started).toHaveLength(2);
	});
});

describe('BatchQueue: unsupported codes and memory', () => {
	it('keeps the probe code so the UI can tell a damaged file from a browser gap', async () => {
		const { queue, executor } = setup();
		executor.probeResult = (j) =>
			j.input.name.startsWith('bad')
				? { kind: 'unsupported', reason: 'The file header is broken.', code: 'corrupt-input' }
				: j.input.name.startsWith('odd')
					? { kind: 'unsupported', reason: 'Only text PDFs.', code: 'unsupported-input' }
					: { kind: 'unsupported', reason: 'No WebCodecs.' };
		queue.add([{ file: file('bad.pdf') }, { file: file('odd.pdf') }, { file: file('new.pdf') }]);
		await tick();
		expect(queue.snapshot.rows.map((r) => r.error)).toEqual([
			{ code: 'corrupt-input', message: 'The file header is broken.' },
			{ code: 'unsupported-input', message: 'Only text PDFs.' },
			{ code: 'unsupported-browser', message: 'No WebCodecs.' }
		]);
	});

	it("prefers the probe's peakMemoryBytes over the size estimate", async () => {
		const { queue, executor } = setup(2, { deviceMemory: 1024 ** 3 });
		executor.probeResult = (j) => (j.input.name === 'tiny.pdf' ? { kind: 'native', peakMemoryBytes: 2 * 1024 ** 3 } : { kind: 'native' });
		const [tiny, big] = queue.add([{ file: file('tiny.pdf', 1000) }, { file: file('big.pdf', 100 * 1024 ** 2) }]);
		expect(queue.get(tiny!)!.memory).toBeUndefined(); // before the probe: the estimate says it's fine
		await tick();
		expect(queue.get(tiny!)!.memory).toMatchObject({ risk: 'likely-fail', peakBytes: 2 * 1024 ** 3 });
		expect(queue.get(big!)!.memory).toMatchObject({ risk: 'warn', peakBytes: 600 * 1024 ** 2 });
	});

	it('passes the format to estimatePeakMemory and recomputes when options or overrides change', async () => {
		const { queue } = setup(2, { deviceMemory: 2 * 1024 ** 3, probe: false });
		const [a] = queue.add([{ file: file('a.pdf', 100 * 1024 ** 2) }]);
		expect(queue.get(a!)!.memory).toBeUndefined(); // 600 MiB of 2 GiB
		queue.setOptions('pdf-to-md', { ocr: 'always' }); // 1.2 GiB
		expect(queue.get(a!)!.memory?.risk).toBe('warn');
		queue.setOptions('pdf-to-md', { ocr: 'off' });
		expect(queue.get(a!)!.memory).toBeUndefined();
		queue.rerun(a!, { ocr: 'always' });
		expect(queue.get(a!)!.memory?.risk).toBe('warn');
	});
});

describe('BatchQueue: stall watchdog', () => {
	it('passes size-scaled no-progress limits to the executor (more for big files, extra before the first report)', async () => {
		const { queue, executor } = setup();
		queue.add([{ file: file('small.pdf', 1024) }, { file: file('big.pdf', 50 * 1048576) }]);
		await tick();
		queue.start();
		await tick();
		const small = executor.jobFor('small.pdf').job;
		const big = executor.jobFor('big.pdf').job;
		expect(small).toMatchObject(stallLimits(1024));
		expect(small.stallMs).toBeGreaterThanOrEqual(DEFAULT_STALL.baseMs);
		expect(big.stallMs).toBe(DEFAULT_STALL.baseMs + 50 * DEFAULT_STALL.perMbMs);
		expect(big.firstProgressStallMs).toBe(big.stallMs! + DEFAULT_STALL.firstProgressExtraMs);
		expect(stallLimits(10 * 1024 ** 3).stallMs).toBe(DEFAULT_STALL.maxMs); // capped
	});

	it('a first stall restarts the row once, automatically; a second stall fails it as "Stopped responding"; Retry starts over', async () => {
		const { queue, executor, events } = setup();
		queue.add([{ file: file('lecture.pdf') }, { file: file('other.pdf') }]);
		await tick();
		queue.start();
		await tick();
		executor.jobFor('other.pdf').resolve(out('other.md'));
		// First stall: the executor has already replaced the hung worker; the queue starts the row again at once.
		executor.jobFor('lecture.pdf').reject(new ConversionError('stalled', undefined, { detail: 'no progress for 60 s' }));
		await tick();
		const restarted = queue.snapshot.rows.find((r) => r.name === 'lecture.pdf')!;
		expect(restarted).toMatchObject({ status: 'converting', label: 'No response, restarting…', attempts: 2 });
		expect(executor.started.filter((s) => s.job.input.name === 'lecture.pdf')).toHaveLength(2);
		expect(events.some((e) => e.type === 'row-failed')).toBe(false);
		// Second stall: the row fails, with the reason, and the batch finishes (nothing stays "converting").
		executor.jobFor('lecture.pdf').reject(new ConversionError('stalled', undefined, { detail: 'no progress for 60 s' }));
		await tick();
		const failed = queue.snapshot.rows.find((r) => r.name === 'lecture.pdf')!;
		expect(failed).toMatchObject({ status: 'failed', error: { code: 'stalled', message: 'This file stopped responding, even after a restart. Try again.' } });
		expect(events.filter((e) => e.type === 'batch-finished')).toHaveLength(1);
		// Retry: a fresh start with a fresh restart allowance; this time it finishes.
		queue.retry(failed.id);
		await tick();
		executor.jobFor('lecture.pdf').reject(new ConversionError('stalled'));
		await tick();
		expect(queue.snapshot.rows.find((r) => r.name === 'lecture.pdf')).toMatchObject({ status: 'converting', label: 'No response, restarting…' });
		executor.jobFor('lecture.pdf').resolve(out('lecture.md'));
		await tick();
		expect(queue.snapshot.rows.find((r) => r.name === 'lecture.pdf')).toMatchObject({ status: 'done', label: undefined });
	});

	it('other failures are not retried, and the watchdog can be turned off', async () => {
		const { queue, executor } = setup(2, { stall: false });
		queue.add([{ file: file('a.pdf') }]);
		await tick();
		queue.start();
		await tick();
		expect(executor.jobFor('a.pdf').job.stallMs).toBeUndefined();
		executor.jobFor('a.pdf').reject(new ConversionError('worker-crashed'));
		await tick();
		expect(queue.snapshot.rows[0]).toMatchObject({ status: 'failed', error: { code: 'worker-crashed' } });
		expect(executor.started).toHaveLength(1);
	});
});
