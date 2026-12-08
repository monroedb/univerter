/**
 * WorkerPool tests with in-process "workers": a MessageChannel pair where one side runs the real engine-host
 * API. Same protocol and Comlink wiring as a real Web Worker; `crash()` simulates a worker error event.
 */
import * as Comlink from 'comlink';
import { afterEach, describe, expect, it } from 'vitest';
import { defineConverter, type InputFile } from './converter.ts';
import { ConversionError } from './errors.ts';
import { MainThreadExecutor, RoutingExecutor } from './executor.ts';
import { WorkerPool, type WorkerLike } from './pool.ts';
import { Registry } from './registry.ts';
import { createEngineHostApi } from './worker-runtime.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let loadAttempts = 0;
const log: string[] = [];

const registry = new Registry([
	defineConverter({
		id: 'test-upper',
		label: 'Upper',
		description: 'uppercases text, 5 steps',
		category: 'documents',
		from: ['txt'],
		to: 'md',
		options: { fields: [{ kind: 'number', id: 'delay', label: 'Delay', default: 5, min: 0, max: 1000 }] },
		engine: async () => ({
			async convert(input, opts, ctx) {
				log.push(`start ${input.name}`);
				for (let i = 1; i <= 5; i++) {
					await sleep(Number(opts.delay));
					ctx.throwIfAborted();
					ctx.onProgress(i / 5, `step ${i}`);
				}
				const text = (await input.blob.text()).toUpperCase();
				log.push(`end ${input.name}`);
				return [{ path: input.name.replace(/\.txt$/, '.md'), type: 'text/markdown', blob: new Blob([text]) }];
			}
		})
	}),
	defineConverter({
		id: 'test-warns',
		label: 'Warns',
		description: 'reports warnings',
		category: 'documents',
		from: ['md'],
		to: 'html',
		options: { fields: [] },
		engine: async () => ({
			async convert(input, _o, ctx) {
				ctx.warn?.('Page 4 was scaled down.');
				ctx.warn?.('Page 4 was scaled down.');
				ctx.warn?.('2 characters have no glyph.');
				ctx.suggest?.({ id: 'ocr', message: '4 slides are pictures of text.', actionLabel: 'Read 4 slides with OCR', options: { ocr: 'always' } });
				ctx.suggest?.({ id: 'ocr', message: 'duplicate', actionLabel: 'x', options: {} });
				return [
					{ path: 'extra.txt', type: 'text/plain', blob: new Blob(['x']) },
					{ path: 'a.html', type: 'text/html', blob: input.blob, primary: true }
				];
			}
		})
	}),
	defineConverter({
		id: 'test-stubborn',
		label: 'Stubborn',
		description: 'ignores cancel',
		category: 'data',
		from: ['csv'],
		to: 'json',
		options: { fields: [] },
		engine: async () => ({
			async convert() {
				await sleep(10_000);
				return [{ path: 'never.json', type: 'application/json', blob: new Blob(['{}']) }];
			}
		})
	}),
	defineConverter({
		id: 'test-locked',
		label: 'Locked',
		description: 'always password-protected',
		category: 'documents',
		from: ['pdf'],
		to: 'txt',
		options: { fields: [] },
		engine: async () => ({
			async convert() {
				throw new ConversionError('password-protected');
			}
		})
	}),
	defineConverter({
		id: 'test-hang',
		label: 'Hang',
		description: 'never finishes and never reports progress (a promise that never settles, like a hung OCR start-up)',
		category: 'data',
		from: ['xml'],
		to: 'csv',
		options: { fields: [] },
		engine: async () => ({
			convert: () => new Promise<never>(() => {})
		})
	}),
	defineConverter({
		id: 'test-steady',
		label: 'Steady',
		description: 'slow but healthy: reports progress every 20 ms for 300 ms; its engine takes 150 ms to load',
		category: 'documents',
		from: ['html'],
		to: 'md',
		options: { fields: [] },
		engine: async () => {
			await sleep(150);
			return {
				async convert(input, _o, ctx) {
					for (let i = 1; i <= 15; i++) {
						await sleep(20);
						ctx.onProgress(i / 15, `step ${i}`);
					}
					return [{ path: 'ok.md', type: 'text/markdown', blob: input.blob }];
				}
			};
		}
	}),
	defineConverter({
		id: 'test-flaky-load',
		label: 'Flaky',
		description: 'engine fails to load once',
		category: 'data',
		from: ['yaml'],
		to: 'json',
		options: { fields: [] },
		engine: async () => {
			loadAttempts++;
			if (loadAttempts === 1) throw new TypeError('Failed to fetch dynamically imported module');
			return { async convert(input) { return [{ path: 'ok.json', type: 'application/json', blob: input.blob }]; } };
		}
	})
]);

interface FakeWorker extends WorkerLike {
	crash(message: string): void;
	terminated: boolean;
}

const workers: FakeWorker[] = [];
function createFakeWorker(): FakeWorker {
	const { port1, port2 } = new MessageChannel();
	Comlink.expose(createEngineHostApi(registry), port2 as unknown as Comlink.Endpoint);
	const events = new EventTarget();
	const w: FakeWorker = {
		terminated: false,
		postMessage: (msg: unknown, transfer?: Transferable[]) => port1.postMessage(msg, transfer ?? []),
		addEventListener: (type: string, l: EventListenerOrEventListenerObject) =>
			type === 'message' ? port1.addEventListener('message', l as never) : events.addEventListener(type, l),
		removeEventListener: (type: string, l: EventListenerOrEventListenerObject) =>
			type === 'message' ? port1.removeEventListener('message', l as never) : events.removeEventListener(type, l),
		start: () => port1.start(),
		terminate: () => {
			w.terminated = true;
			port1.close();
			port2.close();
		},
		crash: (message) => events.dispatchEvent(Object.assign(new Event('error'), { message }))
	};
	workers.push(w);
	return w;
}

const file = (name: string, text: string, format: InputFile['format'] = 'txt'): InputFile => {
	const blob = new Blob([text], { type: 'text/plain' });
	return { name, type: blob.type, size: blob.size, format, blob };
};

let pool: WorkerPool | undefined;
afterEach(() => {
	pool?.dispose();
	workers.length = 0;
	log.length = 0;
});

describe('WorkerPool', () => {
	it('converts a batch with bounded concurrency and reports progress', async () => {
		pool = new WorkerPool({ createWorker: createFakeWorker, concurrency: 2 });
		const progress: number[] = [];
		const jobs = ['a', 'b', 'c', 'd', 'e'].map((n, i) =>
			pool!.run({ id: `j${i}`, converterId: 'test-upper', input: file(`${n}.txt`, `hello ${n}`), onProgress: (f) => n === 'a' && progress.push(f) })
		);
		expect(pool.stats()).toMatchObject({ busy: 2, queued: 3, workers: 2 });
		const results = await Promise.all(jobs);
		expect(await results[0]![0]!.blob.text()).toBe('HELLO A');
		expect(results.map((r) => r[0]!.path)).toEqual(['a.md', 'b.md', 'c.md', 'd.md', 'e.md']);
		expect(workers.length).toBe(2); // reused, never more than the limit
		expect(progress.at(-1)).toBe(1);
		expect(progress).toEqual([...progress].sort((x, y) => x - y)); // monotonic
	});

	it('one failing file does not affect the others, and errors are readable', async () => {
		pool = new WorkerPool({ createWorker: createFakeWorker, concurrency: 2 });
		const results = await Promise.allSettled([
			pool.run({ id: '1', converterId: 'test-upper', input: file('ok.txt', 'x') }),
			pool.run({ id: '2', converterId: 'test-locked', input: file('secret.pdf', '%PDF', 'pdf') }),
			pool.run({ id: '3', converterId: 'test-upper', input: file('empty.txt', '') }),
			pool.run({ id: '4', converterId: 'nope', input: file('x.txt', 'x') })
		]);
		expect(results[0]!.status).toBe('fulfilled');
		const reasons = results.slice(1).map((r) => (r as PromiseRejectedResult).reason as ConversionError);
		expect(reasons.map((e) => [e.code, e.message])).toEqual([
			['password-protected', 'This file is password-protected.'],
			['empty-input', 'This file is empty.'],
			['unsupported-input', "This file can't be converted by this tool."]
		]);
		expect(reasons.every((e) => e instanceof ConversionError)).toBe(true);
	});

	it('cancels queued jobs without starting them and running jobs cooperatively', async () => {
		pool = new WorkerPool({ createWorker: createFakeWorker, concurrency: 1 });
		const running = new AbortController();
		const queued = new AbortController();
		const p1 = pool.run({ id: 'r', converterId: 'test-upper', input: file('run.txt', 'x'), options: { delay: 30 }, signal: running.signal });
		const p2 = pool.run({ id: 'q', converterId: 'test-upper', input: file('queued.txt', 'x'), signal: queued.signal });
		queued.abort();
		await expect(p2).rejects.toMatchObject({ code: 'cancelled' });
		await sleep(40);
		running.abort();
		await expect(p1).rejects.toMatchObject({ code: 'cancelled' });
		expect(log).toEqual(['start run.txt']);
		expect(workers[0]!.terminated).toBe(false); // cooperative cancel keeps the worker
		const after = await pool.run({ id: 'n', converterId: 'test-upper', input: file('next.txt', 'y') });
		expect(after[0]!.path).toBe('next.md');
	});

	it('hard-kills a worker that ignores cancel, then keeps working', async () => {
		pool = new WorkerPool({ createWorker: createFakeWorker, concurrency: 1, cancelGraceMs: 50 });
		const ac = new AbortController();
		const p = pool.run({ id: 's', converterId: 'test-stubborn', input: file('slow.csv', 'a,b', 'csv'), signal: ac.signal });
		await sleep(20);
		ac.abort();
		await expect(p).rejects.toMatchObject({ code: 'cancelled' });
		expect(workers[0]!.terminated).toBe(true);
		await expect(pool.run({ id: 'n', converterId: 'test-upper', input: file('n.txt', 'n') })).resolves.toHaveLength(1);
		expect(workers.length).toBe(2);
	});

	it('times out a stuck job and survives a crashed worker', async () => {
		pool = new WorkerPool({ createWorker: createFakeWorker, concurrency: 2 });
		const stuck = pool.run({ id: 't', converterId: 'test-stubborn', input: file('t.csv', 'x', 'csv'), timeoutMs: 50 });
		const crashing = pool.run({ id: 'c', converterId: 'test-upper', input: file('c.txt', 'x'), options: { delay: 50 } });
		await sleep(10);
		workers[1]!.crash('RuntimeError: unreachable');
		await expect(crashing).rejects.toMatchObject({ code: 'worker-crashed', detail: 'RuntimeError: unreachable' });
		await expect(stuck).rejects.toMatchObject({ code: 'timeout' });
		await expect(pool.run({ id: 'n', converterId: 'test-upper', input: file('n.txt', 'n') })).resolves.toHaveLength(1);
	});

	it('reports engine-load failures readably and retries the load next time', async () => {
		pool = new WorkerPool({ createWorker: createFakeWorker, concurrency: 1 });
		await expect(pool.run({ id: '1', converterId: 'test-flaky-load', input: file('a.yaml', 'a: 1', 'yaml') })).rejects.toMatchObject({
			code: 'engine-load-failed'
		});
		await expect(pool.run({ id: '2', converterId: 'test-flaky-load', input: file('a.yaml', 'a: 1', 'yaml') })).resolves.toHaveLength(1);
	});

	it('carries engine warnings to the primary output, deduplicated', async () => {
		pool = new WorkerPool({ createWorker: createFakeWorker, concurrency: 1 });
		const out = await pool.run({ id: 'w', converterId: 'test-warns', input: file('a.md', '# a', 'md') });
		expect(out.map((o) => o.notes)).toEqual([undefined, ['Page 4 was scaled down.', '2 characters have no glyph.']]);
		expect(out[0]!.suggestions).toBeUndefined();
		expect(out[1]!.suggestions).toEqual([{ id: 'ocr', message: '4 slides are pictures of text.', actionLabel: 'Read 4 slides with OCR', options: { ocr: 'always' } }]);
	});

	it('prefers a worker that already loaded the engine', async () => {
		pool = new WorkerPool({ createWorker: createFakeWorker, concurrency: 2 });
		await Promise.all([
			pool.run({ id: '1', converterId: 'test-upper', input: file('a.txt', 'a') }),
			pool.run({ id: '2', converterId: 'test-locked', input: file('b.pdf', 'b', 'pdf') }).catch(() => {})
		]);
		log.length = 0;
		await pool.run({ id: '3', converterId: 'test-upper', input: file('c.txt', 'c') });
		expect(workers.length).toBe(2);
		expect(pool.stats().busy).toBe(0);
	});

	it('runs probes on a reserved worker while every worker is busy converting', async () => {
		pool = new WorkerPool({ createWorker: createFakeWorker, concurrency: 1 });
		const long = pool.run({ id: 'l', converterId: 'test-upper', input: file('long.txt', 'x'), options: { delay: 60 } });
		const t0 = Date.now();
		await expect(pool.probe({ id: 'p', converterId: 'test-upper', input: file('new.txt', 'n') })).resolves.toEqual({ kind: 'native' });
		expect(Date.now() - t0).toBeLessThan(200); // didn't wait ~300 ms for the conversion
		expect(workers.length).toBe(2);
		// The reserved worker never takes conversions: a second run waits for the first.
		const second = pool.run({ id: 's', converterId: 'test-upper', input: file('second.txt', 'y') });
		expect(pool.stats().queued).toBe(1);
		await Promise.all([long, second]);
		expect(workers.length).toBe(2);
	});

	it('probes, and rejects everything after dispose', async () => {
		pool = new WorkerPool({ createWorker: createFakeWorker, concurrency: 1 });
		await expect(pool.probe({ id: 'p', converterId: 'test-upper', input: file('a.txt', 'a') })).resolves.toEqual({ kind: 'native' });
		const pending = pool.run({ id: 'x', converterId: 'test-upper', input: file('x.txt', 'x'), options: { delay: 50 } });
		pool.dispose();
		await expect(pending).rejects.toMatchObject({ code: 'cancelled' });
		await expect(pool.run({ id: 'y', converterId: 'test-upper', input: file('y.txt', 'y') })).rejects.toMatchObject({ code: 'cancelled' });
	});
});

describe('MainThreadExecutor and RoutingExecutor', () => {
	it('runs in-process with the same semantics and routes by runsOn', async () => {
		const main = new MainThreadExecutor(registry, 1);
		const out = await main.run({ id: 'm', converterId: 'test-upper', input: file('m.txt', 'main') });
		expect(await out[0]!.blob.text()).toBe('MAIN');
		const ac = new AbortController();
		const p = main.run({ id: 'm2', converterId: 'test-upper', input: file('m2.txt', 'x'), options: { delay: 30 }, signal: ac.signal });
		setTimeout(() => ac.abort(), 10);
		await expect(p).rejects.toMatchObject({ code: 'cancelled' });
		await expect(main.run({ id: 'm3', converterId: 'test-upper', input: file('m3.txt', 'x'), options: { delay: 30 }, timeoutMs: 20 })).rejects.toMatchObject({
			code: 'timeout'
		});
		pool = new WorkerPool({ createWorker: createFakeWorker, concurrency: 1 });
		const routed = new RoutingExecutor(registry, pool, main);
		await expect(routed.run({ id: 'w', converterId: 'test-upper', input: file('w.txt', 'w') })).resolves.toHaveLength(1);
		expect(workers.length).toBe(1);
	});

	describe('stall watchdog', () => {
		it('a hung job rejects with "stalled"; its worker is terminated and replaced; other jobs are unaffected', async () => {
			pool = new WorkerPool({ createWorker: createFakeWorker, concurrency: 2 });
			const t0 = Date.now();
			const [hung, ok] = await Promise.allSettled([
				pool.run({ id: 'h', converterId: 'test-hang', input: file('stuck.xml', '<a/>', 'xml'), stallMs: 80 }),
				pool.run({ id: 'o', converterId: 'test-upper', input: file('ok.txt', 'fine') })
			]);
			expect(hung.status).toBe('rejected');
			expect((hung as PromiseRejectedResult).reason).toMatchObject({ code: 'stalled' });
			expect(Date.now() - t0).toBeGreaterThanOrEqual(75);
			expect(ok.status).toBe('fulfilled');
			expect(workers.filter((w) => w.terminated)).toHaveLength(1); // the hung worker, and only it
			// The hung worker is gone from the pool; the next jobs get working workers (a replacement is spawned on demand).
			expect(pool.stats()).toMatchObject({ workers: 1, busy: 0 });
			const again = await Promise.all(['n1', 'n2'].map((n) => pool!.run({ id: n, converterId: 'test-upper', input: file(`${n}.txt`, n) })));
			expect(await Promise.all(again.map((o) => o[0]!.blob.text()))).toEqual(['N1', 'N2']);
			expect(pool.stats()).toMatchObject({ workers: 2, busy: 0 });
			expect(workers.filter((w) => !w.terminated)).toHaveLength(2);
		});

		it('steady progress keeps a slow job alive; the first report gets the start-up allowance', async () => {
			pool = new WorkerPool({ createWorker: createFakeWorker, concurrency: 1 });
			// 150 ms engine load before the first report, then a report every 20 ms: fine with 100 ms + 300 ms allowance.
			const out = await pool.run({ id: 's', converterId: 'test-steady', input: file('a.html', '<p>x</p>', 'html'), stallMs: 100, firstProgressStallMs: 300 });
			expect(out[0]!.path).toBe('ok.md');
			// Without the start-up allowance the 150 ms engine load counts as a stall.
			await expect(
				pool.run({ id: 't', converterId: 'test-steady', input: file('b.html', '<p>x</p>', 'html'), stallMs: 100 })
			).resolves.toBeTruthy(); // the engine is already loaded in this (warm) worker, so no start-up gap now
			pool.dispose();
			pool = new WorkerPool({ createWorker: createFakeWorker, concurrency: 1 });
			await expect(pool.run({ id: 'u', converterId: 'test-steady', input: file('c.html', '<p>x</p>', 'html'), stallMs: 100 })).rejects.toMatchObject({
				code: 'stalled'
			});
		});

		it('no stallMs: no watchdog (a job may take as long as it needs)', async () => {
			pool = new WorkerPool({ createWorker: createFakeWorker, concurrency: 1 });
			const ac = new AbortController();
			const p = pool.run({ id: 'x', converterId: 'test-hang', input: file('x.xml', '<a/>', 'xml'), signal: ac.signal });
			await sleep(150);
			expect(pool.stats().busy).toBe(1);
			ac.abort();
			await expect(p).rejects.toMatchObject({ code: 'cancelled' });
		});

		it('the main-thread executor stops a hung job too', async () => {
			const exec = new MainThreadExecutor(registry);
			await expect(exec.run({ id: 'm', converterId: 'test-hang', input: file('m.xml', '<a/>', 'xml'), stallMs: 60 })).rejects.toMatchObject({ code: 'stalled' });
			// and it is free for the next job
			const out = await exec.run({ id: 'm2', converterId: 'test-upper', input: file('m.txt', 'ok') });
			expect(await out[0]!.blob.text()).toBe('OK');
		});
	});
});
