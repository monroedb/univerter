/**
 * A pool of Web Workers running EngineHosts (docs/DECISIONS.md D3).
 *
 * - One job per worker at a time; workers are created lazily up to `concurrency` and reused.
 * - Probes are quick and the UI waits on them, so when every worker is busy they run on one extra, reserved
 *   worker instead of waiting behind long conversions.
 * - Prefers a worker that already loaded the job's engine (no second download/compile).
 * - Cancel: a queued job is dropped; a running job gets a cooperative cancel (its AbortSignal fires inside the
 *   worker), and if it hasn't stopped after `cancelGraceMs` the worker is terminated and replaced (hard cancel).
 * - Timeout and crash: the worker is replaced and only that job fails (`timeout` / `worker-crashed`).
 * - Every rejection is a ConversionError; one bad file never takes down the rest of the batch.
 */
import * as Comlink from 'comlink';
import type { OutputFile, Support } from './converter.ts';
import type { RunRequest } from './engine-host.ts';
import { ConversionError, fromSerializedError, isConversionError } from './errors.ts';
import { defaultConcurrency, type Executor, type Job, type ProbeJob } from './executor.ts';
import type { EngineHostApi } from './worker-runtime.ts';

/** The parts of `Worker` the pool uses (lets tests use an in-process MessagePort pair). */
export interface WorkerLike extends Comlink.Endpoint {
	terminate(): void;
}

export interface WorkerPoolOptions {
	/** e.g. `() => new Worker(new URL('./engine-worker.ts', import.meta.url), { type: 'module' })` */
	createWorker: () => WorkerLike;
	/** Defaults to `navigator.hardwareConcurrency - 1` (at least 1). */
	concurrency?: number;
	/** How long a running job may take to honour a cancel before its worker is killed. Default 1500 ms. */
	cancelGraceMs?: number;
}

export interface PoolStats {
	readonly workers: number;
	readonly busy: number;
	readonly queued: number;
	readonly concurrency: number;
}

interface Slot {
	readonly worker: WorkerLike;
	readonly api: Comlink.Remote<EngineHostApi>;
	readonly warm: Set<string>;
	/** The extra worker reserved for probes; never counts towards `concurrency`. */
	readonly probeOnly: boolean;
	busy: boolean;
	/** Set while a job runs: called when the worker dies so only that job fails. */
	onCrash: ((detail: string) => void) | undefined;
	readonly detach: () => void;
}

type Task =
	| { kind: 'run'; job: Job; resolve: (v: OutputFile[]) => void; reject: (e: ConversionError) => void; onAbort?: () => void }
	| { kind: 'probe'; job: ProbeJob; resolve: (v: Support) => void; reject: (e: ConversionError) => void; onAbort?: () => void };

export class WorkerPool implements Executor {
	readonly #createWorker: () => WorkerLike;
	readonly #cancelGraceMs: number;
	#concurrency: number;
	readonly #slots: Slot[] = [];
	readonly #queue: Task[] = [];
	#disposed = false;

	constructor(options: WorkerPoolOptions) {
		this.#createWorker = options.createWorker;
		this.#cancelGraceMs = options.cancelGraceMs ?? 1500;
		this.#concurrency = Math.max(1, Math.floor(options.concurrency ?? defaultConcurrency()));
	}

	get concurrency(): number {
		return this.#concurrency;
	}

	/** User override from settings. Extra idle workers are released; busy ones finish their job first. */
	setConcurrency(n: number): void {
		this.#concurrency = Math.max(1, Math.floor(n));
		this.#pump();
	}

	stats(): PoolStats {
		return {
			workers: this.#slots.length,
			busy: this.#slots.filter((s) => s.busy).length,
			queued: this.#queue.length,
			concurrency: this.#concurrency
		};
	}

	run(job: Job): Promise<OutputFile[]> {
		return new Promise((resolve, reject) => this.#enqueue({ kind: 'run', job, resolve, reject }));
	}

	/** Probes jump the queue: they are quick and the UI is waiting to label the row. */
	probe(job: ProbeJob): Promise<Support> {
		return new Promise((resolve, reject) => this.#enqueue({ kind: 'probe', job, resolve, reject }, true));
	}

	dispose(): void {
		this.#disposed = true;
		for (const t of this.#queue.splice(0)) {
			if (t.onAbort) t.job.signal?.removeEventListener('abort', t.onAbort);
			t.reject(new ConversionError('cancelled'));
		}
		for (const s of this.#slots.splice(0)) {
			s.onCrash?.('pool disposed');
			this.#kill(s);
		}
	}

	#enqueue(task: Task, front = false): void {
		if (this.#disposed || task.job.signal?.aborted) {
			task.reject(new ConversionError('cancelled'));
			return;
		}
		task.onAbort = () => {
			const i = this.#queue.indexOf(task);
			if (i >= 0) {
				this.#queue.splice(i, 1);
				task.reject(new ConversionError('cancelled'));
			}
		};
		task.job.signal?.addEventListener('abort', task.onAbort, { once: true });
		if (front) this.#queue.unshift(task);
		else this.#queue.push(task);
		this.#pump();
	}

	#pump(): void {
		if (this.#disposed) return;
		const normal = () => this.#slots.filter((s) => !s.probeOnly);
		// Release idle normal workers above the concurrency limit.
		for (let extra = normal().length - this.#concurrency; extra > 0; extra--) {
			const idle = this.#slots.findIndex((s) => !s.probeOnly && !s.busy);
			if (idle < 0) break;
			this.#kill(this.#slots.splice(idle, 1)[0]!);
		}
		// Walk the queue in order; a run that has to wait doesn't block a probe behind it.
		for (let i = 0; i < this.#queue.length; ) {
			const task = this.#queue[i]!;
			const slot = task.kind === 'run' ? this.#runSlot(task.job.converterId) : this.#probeSlotFor(task.job.converterId);
			if (!slot) {
				i++;
				continue;
			}
			this.#queue.splice(i, 1);
			if (task.onAbort) task.job.signal?.removeEventListener('abort', task.onAbort);
			this.#dispatch(slot, task);
		}
	}

	/** An idle normal worker (warm one preferred), or a new one if under the concurrency limit. */
	#runSlot(converterId: string): Slot | undefined {
		const normal = this.#slots.filter((s) => !s.probeOnly);
		if (normal.filter((s) => s.busy).length >= this.#concurrency) return undefined;
		const idle = normal.find((s) => !s.busy && s.warm.has(converterId)) ?? normal.find((s) => !s.busy);
		if (idle) return idle;
		return normal.length < this.#concurrency ? this.#spawn(false) : undefined;
	}

	/** Probes use an idle normal worker if there is one, otherwise the reserved probe worker. */
	#probeSlotFor(converterId: string): Slot | undefined {
		const normal = this.#slots.filter((s) => !s.probeOnly);
		const busyNormal = normal.filter((s) => s.busy).length;
		const idle = normal.find((s) => !s.busy && s.warm.has(converterId)) ?? normal.find((s) => !s.busy);
		if (idle && busyNormal < this.#concurrency) return idle;
		const reserved = this.#slots.find((s) => s.probeOnly);
		if (reserved) return reserved.busy ? undefined : reserved;
		return this.#spawn(true);
	}

	#spawn(probeOnly: boolean): Slot {
		const worker = this.#createWorker();
		const api = Comlink.wrap<EngineHostApi>(worker);
		const onError = (ev: Event) => {
			const detail = (ev as ErrorEvent).message || ev.type;
			const s = this.#slots.find((x) => x.worker === worker);
			if (!s) return;
			if (s.onCrash) s.onCrash(detail);
			else this.#replace(s);
		};
		worker.addEventListener('error', onError as EventListener);
		worker.addEventListener('messageerror', onError as EventListener);
		const slot: Slot = {
			worker,
			api,
			warm: new Set(),
			probeOnly,
			busy: false,
			onCrash: undefined,
			detach: () => {
				worker.removeEventListener('error', onError as EventListener);
				worker.removeEventListener('messageerror', onError as EventListener);
			}
		};
		this.#slots.push(slot);
		return slot;
	}

	#kill(slot: Slot): void {
		slot.detach();
		try {
			slot.api[Comlink.releaseProxy]();
		} catch {
			/* already released */
		}
		slot.worker.terminate();
	}

	/** Terminate a (stuck or crashed) worker and drop its slot; the pump spawns a fresh one when needed. */
	#replace(slot: Slot): void {
		const i = this.#slots.indexOf(slot);
		if (i >= 0) this.#slots.splice(i, 1);
		this.#kill(slot);
	}

	#dispatch(slot: Slot, task: Task): void {
		slot.busy = true;
		const { job } = task;
		let settled = false;
		let graceTimer: ReturnType<typeof setTimeout> | undefined;
		let deadline: ReturnType<typeof setTimeout> | undefined;
		let stallTimer: ReturnType<typeof setTimeout> | undefined;

		const finish = (outcome: () => void, workerUsable: boolean) => {
			if (settled) return;
			settled = true;
			clearTimeout(graceTimer);
			clearTimeout(deadline);
			clearTimeout(stallTimer);
			job.signal?.removeEventListener('abort', onAbort);
			slot.onCrash = undefined;
			if (workerUsable) slot.busy = false;
			else this.#replace(slot);
			outcome();
			this.#pump();
		};

		const onAbort = () => {
			void slot.api.cancel(job.id).catch(() => {});
			graceTimer = setTimeout(() => finish(() => task.reject(new ConversionError('cancelled')), false), this.#cancelGraceMs);
		};
		job.signal?.addEventListener('abort', onAbort, { once: true });

		slot.onCrash = (detail) =>
			finish(
				() => task.reject(this.#disposed ? new ConversionError('cancelled') : new ConversionError('worker-crashed', undefined, { detail })),
				false
			);

		if (task.kind === 'run' && task.job.timeoutMs) {
			deadline = setTimeout(() => finish(() => task.reject(new ConversionError('timeout')), false), task.job.timeoutMs);
		}
		// Stall watchdog: no progress for too long means a hung engine (e.g. a promise that never settles inside the
		// worker). The worker is terminated and replaced (`workerUsable: false`), so whatever hung goes with it.
		const stallMs = task.kind === 'run' ? task.job.stallMs : undefined;
		const armStall = (ms: number | undefined) => {
			if (!ms) return;
			clearTimeout(stallTimer);
			stallTimer = setTimeout(
				() => finish(() => task.reject(new ConversionError('stalled', undefined, { detail: `no progress for ${Math.round(ms / 1000)} s` })), false),
				ms
			);
		};
		if (task.kind === 'run') armStall(task.job.firstProgressStallMs ?? stallMs);

		const req: RunRequest = {
			jobId: job.id,
			converterId: job.converterId,
			input: job.input,
			...(job.options ? { options: job.options } : {})
		};
		const transportError = (e: unknown) =>
			isConversionError(e) ? (e as ConversionError) : new ConversionError('worker-crashed', undefined, { detail: String(e) });

		if (task.kind === 'run') {
			const onProgress = task.job.onProgress;
			const progress = Comlink.proxy((f: number, label?: string) => {
				if (settled) return;
				armStall(stallMs);
				onProgress?.(f, label);
			});
			slot.api.run(req, progress).then(
				(res) => {
					slot.warm.add(job.converterId);
					// Progress travels on its own port, so the worker's final 1.0 may arrive after the result: send it here.
					if (res.ok && !settled) onProgress?.(1);
					finish(() => (res.ok ? task.resolve(res.outputs) : task.reject(fromSerializedError(res.error))), true);
				},
				(e) => finish(() => task.reject(transportError(e)), false)
			);
		} else {
			slot.api.probe(req).then(
				(res) => {
					slot.warm.add(job.converterId);
					finish(() => (res.ok ? task.resolve(res.support) : task.reject(fromSerializedError(res.error))), true);
				},
				(e) => finish(() => task.reject(transportError(e)), false)
			);
		}
	}
}
