/**
 * Executors run jobs. The batch queue talks only to this interface, so the same UI can drive a pool of Web Workers
 * (web), the main thread (DOM-only engines), or later native engines in a desktop app (Tauri).
 */
import type { InputFile, OutputFile, Support } from './converter.ts';
import { EngineHost, type ProgressFn } from './engine-host.ts';
import { ConversionError, fromSerializedError } from './errors.ts';
import type { Registry } from './registry.ts';

export interface Job {
	/** Unique per attempt (a retry gets a new id). */
	readonly id: string;
	readonly converterId: string;
	readonly input: InputFile;
	readonly options?: Readonly<Record<string, unknown>>;
	readonly onProgress?: ProgressFn;
	/** Abort to cancel. Queued jobs are dropped; running jobs get a cooperative cancel, then a hard kill. */
	readonly signal?: AbortSignal;
	/** Optional hard limit for this job. */
	readonly timeoutMs?: number;
	/**
	 * Stall watchdog: when no progress report arrives for this long, the job is stopped (its worker terminated and
	 * replaced) and rejects with `stalled`. Measured between progress reports; see `firstProgressStallMs`.
	 */
	readonly stallMs?: number;
	/** Allowance before the first progress report (engine download and start-up). Default: `stallMs`. */
	readonly firstProgressStallMs?: number;
}

export type ProbeJob = Omit<Job, 'onProgress' | 'timeoutMs' | 'stallMs' | 'firstProgressStallMs'>;

export interface Executor {
	/** How many jobs run at once. */
	readonly concurrency: number;
	/** Resolves with the outputs, or rejects with a ConversionError (never anything else). */
	run(job: Job): Promise<OutputFile[]>;
	/** Capability check for one file before converting it. Rejects with a ConversionError. */
	probe(job: ProbeJob): Promise<Support>;
	/** Stops everything and frees resources. Pending jobs reject with `cancelled`. */
	dispose(): void;
}

const cancelled = () => new ConversionError('cancelled');

/** Leave one core for the UI; at least one worker. */
export function defaultConcurrency(): number {
	const cores = globalThis.navigator?.hardwareConcurrency ?? 2;
	return Math.max(1, cores - 1);
}

/**
 * Runs engines in-process on the main thread, for the few converters with `runsOn: 'main'` (DOM-only APIs).
 * Concurrency is kept low because this work competes with the UI.
 */
export class MainThreadExecutor implements Executor {
	readonly #host: EngineHost;
	readonly #limit: number;
	#active = 0;
	readonly #waiting: Array<() => void> = [];
	#disposed = false;

	constructor(registry: Registry, concurrency = 1) {
		this.#host = new EngineHost(registry);
		this.#limit = Math.max(1, concurrency);
	}

	get concurrency(): number {
		return this.#limit;
	}

	async run(job: Job): Promise<OutputFile[]> {
		await this.#acquire(job.signal);
		try {
			const onAbort = () => this.#host.cancel(job.id);
			job.signal?.addEventListener('abort', onAbort, { once: true });
			let timedOut = false;
			const timer = job.timeoutMs
				? setTimeout(() => {
						timedOut = true;
						this.#host.cancel(job.id);
					}, job.timeoutMs)
				: undefined;
			// Stall watchdog: the main thread can't be killed, so a stalled job is cancelled cooperatively and the row
			// released right away (whatever hung is left to finish or be collected).
			let stallTimer: ReturnType<typeof setTimeout> | undefined;
			let onStall: (e: ConversionError) => void = () => {};
			const stalled = new Promise<never>((_, reject) => (onStall = reject));
			const armStall = (ms: number | undefined) => {
				if (!ms) return;
				clearTimeout(stallTimer);
				stallTimer = setTimeout(() => {
					this.#host.cancel(job.id);
					onStall(new ConversionError('stalled', undefined, { detail: `no progress for ${Math.round(ms / 1000)} s` }));
				}, ms);
			};
			armStall(job.firstProgressStallMs ?? job.stallMs);
			try {
				const res = await Promise.race([
					this.#host.run(
						{ jobId: job.id, converterId: job.converterId, input: job.input, ...(job.options ? { options: job.options } : {}) },
						(f, label) => {
							armStall(job.stallMs);
							job.onProgress?.(f, label);
						}
					),
					stalled
				]);
				if (res.ok) return res.outputs;
				throw timedOut ? new ConversionError('timeout') : fromSerializedError(res.error);
			} finally {
				clearTimeout(timer);
				clearTimeout(stallTimer);
				job.signal?.removeEventListener('abort', onAbort);
			}
		} finally {
			this.#release();
		}
	}

	async probe(job: ProbeJob): Promise<Support> {
		const res = await this.#host.probe({
			jobId: job.id,
			converterId: job.converterId,
			input: job.input,
			...(job.options ? { options: job.options } : {})
		});
		if (res.ok) return res.support;
		throw fromSerializedError(res.error);
	}

	dispose(): void {
		this.#disposed = true;
		this.#waiting.splice(0).forEach((wake) => wake());
	}

	#acquire(signal?: AbortSignal): Promise<void> {
		if (this.#disposed || signal?.aborted) return Promise.reject(cancelled());
		if (this.#active < this.#limit) {
			this.#active++;
			return Promise.resolve();
		}
		return new Promise((resolve, reject) => {
			const wake = () => {
				signal?.removeEventListener('abort', onAbort);
				if (this.#disposed) return reject(cancelled());
				this.#active++;
				resolve();
			};
			const onAbort = () => {
				const i = this.#waiting.indexOf(wake);
				if (i >= 0) this.#waiting.splice(i, 1);
				reject(cancelled());
			};
			signal?.addEventListener('abort', onAbort, { once: true });
			this.#waiting.push(wake);
		});
	}

	#release(): void {
		this.#active--;
		this.#waiting.shift()?.();
	}
}

/** Sends each job to the worker pool or the main thread according to its spec's `runsOn`. */
export class RoutingExecutor implements Executor {
	readonly #registry: Registry;
	readonly #worker: Executor;
	readonly #main: Executor;

	constructor(registry: Registry, worker: Executor, main: Executor) {
		this.#registry = registry;
		this.#worker = worker;
		this.#main = main;
	}

	get concurrency(): number {
		return this.#worker.concurrency;
	}

	run(job: Job): Promise<OutputFile[]> {
		return this.#pick(job.converterId).run(job);
	}

	probe(job: ProbeJob): Promise<Support> {
		return this.#pick(job.converterId).probe(job);
	}

	dispose(): void {
		this.#worker.dispose();
		this.#main.dispose();
	}

	#pick(converterId: string): Executor {
		return this.#registry.get(converterId)?.runsOn === 'main' ? this.#main : this.#worker;
	}
}
