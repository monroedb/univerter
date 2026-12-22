/**
 * BatchQueue: the UI-free batch engine behind the home page (docs/DECISIONS.md D3).
 *
 * It owns one row per file: detects the format, picks a default target, probes support, estimates memory, and runs
 * conversions through an `Executor`. It knows nothing about the DOM or Svelte. State is exposed as an immutable
 * snapshot plus a `subscribe` that matches the Svelte store contract, so `$queue` works directly.
 *
 * Rules:
 * - One file failing never affects the others: every job settles its own row and nothing else.
 * - Rows start in the order they were started (FIFO). The queue hands the executor at most `executor.concurrency`
 *   jobs at a time (the executor's pool still enforces its own limit), so a "converting" row really is converting
 *   and cancelling a waiting row costs nothing.
 * - Progress is coalesced: subscribers hear about progress at most every `notifyIntervalMs`; structural changes
 *   (status, rows added or removed) are delivered on the next microtask.
 * - File contents never leave the queue except into `executor.run`/`probe`, and nothing is persisted here; defaults
 *   come in and go out through callbacks so the app decides what to store.
 */
import type { AnyConverterSpec, InputFile, OutputFile, Support } from './converter.ts';
import { ConversionError, isConversionError, type ErrorCode } from './errors.ts';
import type { Executor } from './executor.ts';
import { detectFormat, formatInfo, knownUnsupported, type FormatId } from './formats.ts';
import { assessMemory, deviceMemoryBytes, formatBytes, type MemoryRisk } from './memory.ts';
import { resolveOptions, type OptionValue, type OptionValues } from './options.ts';
import type { Registry } from './registry.ts';

export type RowStatus = 'queued' | 'probing' | 'converting' | 'done' | 'failed' | 'cancelled' | 'unsupported';

export interface RowError {
	readonly code: ErrorCode | 'unknown-format' | 'no-converter';
	/** Plain sentence for the user. */
	readonly message: string;
	readonly detail?: string;
}

export interface MemoryWarning {
	readonly risk: Exclude<MemoryRisk, 'ok'>;
	readonly peakBytes: number;
	/** Plain sentence for the user. */
	readonly message: string;
}

export interface QueueRow {
	readonly id: string;
	readonly file: Blob;
	readonly name: string;
	readonly size: number;
	/** Browser MIME type (may be empty). */
	readonly type: string;
	/** Path inside a dropped folder including the file name ("photos/2024/a.heic"), or "" for loose files. */
	readonly relativePath: string;
	/** Detected format, or undefined when we can't tell. */
	readonly format: FormatId | undefined;
	/** Selected converter id. */
	readonly target: string | undefined;
	/** Converter ids that accept this format, in registry order. */
	readonly targets: readonly string[];
	readonly status: RowStatus;
	/** 0..1 while converting; undefined until the engine reports. */
	readonly progress: number | undefined;
	/** Short engine label ("Page 3 of 40"). */
	readonly label: string | undefined;
	readonly error: RowError | undefined;
	/** Last probe result for the current target and options. */
	readonly support: Support | undefined;
	readonly outputs: readonly OutputFile[] | undefined;
	/** Total bytes of `outputs`. */
	readonly outputBytes: number | undefined;
	readonly memory: MemoryWarning | undefined;
	/** How many times this row has been run (retries included). */
	readonly attempts: number;
	/**
	 * Row-only option overrides (e.g. a suggestion's `{ ocr: 'always' }`), merged over the converter's options for this
	 * row only. Never persisted and never written back to the converter's options. Cleared when the target changes.
	 */
	readonly optionOverrides: Readonly<Record<string, OptionValue>> | undefined;
}

export interface QueueCounts {
	readonly total: number;
	readonly queued: number;
	readonly probing: number;
	readonly converting: number;
	readonly done: number;
	readonly failed: number;
	readonly cancelled: number;
	readonly unsupported: number;
	/** Rows started but not finished (waiting for a slot or converting). */
	readonly pending: number;
	readonly bytes: number;
}

export interface QueueSnapshot {
	readonly rows: readonly QueueRow[];
	readonly counts: QueueCounts;
	/** True while any row is waiting to run or running. */
	readonly running: boolean;
}

export type QueueEvent =
	| { readonly type: 'row-done'; readonly row: QueueRow }
	| { readonly type: 'row-failed'; readonly row: QueueRow }
	| { readonly type: 'row-cancelled'; readonly row: QueueRow }
	/** Everything that was started has settled. Counts are for this run only. */
	| { readonly type: 'batch-finished'; readonly done: number; readonly failed: number; readonly cancelled: number };

export interface AddInput {
	readonly file: File | (Blob & { readonly name: string });
	/** Path inside a dropped folder, including the file name. */
	readonly relativePath?: string;
	/**
	 * Converter to use when it accepts this file's format (e.g. the converter of the tool page the file was dropped
	 * on). Wins over remembered defaults for this file only; files it can't take get their usual default.
	 */
	readonly preferredTarget?: string;
}

export interface BatchQueueOptions {
	readonly registry: Pick<Registry, 'get' | 'convertersFor'>;
	readonly executor: Executor;
	/** Persisted default converter for a format, if any (validated against the registry). */
	readonly defaultTarget?: (format: FormatId) => string | undefined;
	/** Called when the user sets a target for every file of a format, so the app can persist it. */
	readonly onDefaultTargetChange?: (format: FormatId, converterId: string) => void;
	/** Persisted options per converter (resolved against the schema, so junk is dropped). */
	readonly initialOptions?: (converterId: string) => Readonly<Record<string, unknown>> | undefined;
	/** Device memory in bytes for warnings. Defaults to `navigator.deviceMemory`. */
	readonly deviceMemory?: number;
	/** Minimum gap between progress notifications. Default 100 ms. */
	readonly notifyIntervalMs?: number;
	/** Run a support probe per row. Default true. */
	readonly probe?: boolean;
	/** Delay before re-probing after an options change. Default 300 ms. */
	readonly reprobeDelayMs?: number;
	/**
	 * Stall watchdog (see `stallLimits`). A job that reports no progress for its limit is stopped, its worker replaced,
	 * and the row restarted once automatically; a second stall fails the row with `stalled` ("Stopped responding").
	 * `false` turns it off.
	 */
	readonly stall?: Partial<StallPolicy> | false;
}

/**
 * How long a job may go without progress. Measured on a batch of real slide decks with OCR re-runs (145 runs:
 * Chrome 10, WebKit 10, Firefox 125, three batches at once): the longest silence of a healthy file was 5.7 s (Firefox
 * under load); a genuine hang (tesseract recognition in Firefox, about 1 in 17 runs of one deck) never resumes on its
 * own. The longest single uninterrupted step seen anywhere is an 8000×8000 image encode (about 13 s on desktop), and
 * OCR recognition now sends heartbeats. Slow phones run 3–5× slower, so: 30 s base, more for big inputs, and extra
 * before the first report (engine download and start-up on a slow connection).
 */
export interface StallPolicy {
	readonly baseMs: number;
	readonly perMbMs: number;
	readonly maxMs: number;
	/** Extra allowance before the first progress report. */
	readonly firstProgressExtraMs: number;
}

export const DEFAULT_STALL: StallPolicy = { baseMs: 30_000, perMbMs: 4_000, maxMs: 600_000, firstProgressExtraMs: 60_000 };

/** No-progress limits for one file: `stallMs` between reports, `firstProgressStallMs` before the first one. */
export function stallLimits(sizeBytes: number, policy: StallPolicy = DEFAULT_STALL): { stallMs: number; firstProgressStallMs: number } {
	const stallMs = Math.min(policy.maxMs, Math.round(policy.baseMs + (Math.max(0, sizeBytes) / 1048576) * policy.perMbMs));
	return { stallMs, firstProgressStallMs: Math.min(policy.maxMs + policy.firstProgressExtraMs, stallMs + policy.firstProgressExtraMs) };
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

interface RowRuntime {
	/** Aborts the running job (or the probe). */
	job?: AbortController;
	probe?: AbortController;
	/** A start was requested while probing; run as soon as the probe settles. */
	startAfterProbe?: boolean;
	/** AddInput.preferredTarget, kept until the format is known (sniffing is async). */
	preferred?: string;
	/** `rerun` aborted the running job: when it settles, probe and run again instead of settling as cancelled. */
	restart?: boolean;
	/** The row is in the pending FIFO or submitted to the executor. */
	inFlight?: boolean;
	/** The watchdog already restarted this row once; a second stall fails it (reset by a manual retry). */
	stallRetried?: boolean;
}

const UNKNOWN_FORMAT = "Univerter can't tell what kind of file this is.";
/** A recognised type with no converter (yet): named, so the user knows we know what it is. */
const notSupportedYet = (name: string) => `${name} files aren't supported yet.`;

export class BatchQueue {
	readonly #registry: BatchQueueOptions['registry'];
	readonly #executor: Executor;
	readonly #opts: BatchQueueOptions;
	readonly #notifyMs: number;
	readonly #rows = new Map<string, QueueRow>();
	readonly #runtime = new Map<string, RowRuntime>();
	#order: string[] = [];
	readonly #pending: string[] = [];
	readonly #active = new Set<string>();
	readonly #options = new Map<string, OptionValues>();
	readonly #defaults = new Map<FormatId, string>();
	readonly #reprobeTimers = new Map<string, ReturnType<typeof setTimeout>>();
	#nextId = 1;
	#snapshot: QueueSnapshot | undefined;
	readonly #subscribers = new Set<(s: QueueSnapshot) => void>();
	readonly #listeners = new Set<(e: QueueEvent) => void>();
	#microtaskQueued = false;
	#progressTimer: ReturnType<typeof setTimeout> | undefined;
	#lastNotify = 0;
	#cycle = { done: 0, failed: 0, cancelled: 0, started: false };
	#disposed = false;

	constructor(options: BatchQueueOptions) {
		this.#opts = options;
		this.#registry = options.registry;
		this.#executor = options.executor;
		this.#notifyMs = options.notifyIntervalMs ?? 100;
	}

	// ---- observation ---------------------------------------------------------------------------------------------

	/** Current state. Cheap: rebuilt only after a change. Row objects are replaced (never mutated) when they change. */
	get snapshot(): QueueSnapshot {
		if (!this.#snapshot) this.#snapshot = this.#build();
		return this.#snapshot;
	}

	/** Svelte store contract: called immediately, then after changes. Returns an unsubscribe function. */
	subscribe(fn: (s: QueueSnapshot) => void): () => void {
		this.#subscribers.add(fn);
		fn(this.snapshot);
		return () => this.#subscribers.delete(fn);
	}

	/** Lifecycle events (row done/failed/cancelled, batch finished). Returns an unsubscribe function. */
	on(fn: (e: QueueEvent) => void): () => void {
		this.#listeners.add(fn);
		return () => this.#listeners.delete(fn);
	}

	get(rowId: string): QueueRow | undefined {
		return this.#rows.get(rowId);
	}

	/** Deliver pending notifications now (tests, or before reading the DOM). */
	flush(): void {
		this.#microtaskQueued = false;
		if (this.#progressTimer) clearTimeout(this.#progressTimer);
		this.#progressTimer = undefined;
		this.#emit();
	}

	// ---- input ----------------------------------------------------------------------------------------------------

	/** Adds files as queued rows (not started). Returns the new row ids in order. */
	add(files: readonly AddInput[]): string[] {
		const ids: string[] = [];
		for (const { file, relativePath, preferredTarget } of files) {
			const id = `r${this.#nextId++}`;
			const format = detectFormat(file.name, file.type ?? '');
			const row: QueueRow = {
				id,
				file,
				name: file.name,
				size: file.size,
				type: file.type ?? '',
				relativePath: relativePath ?? '',
				format,
				target: undefined,
				targets: [],
				status: 'queued',
				progress: undefined,
				label: undefined,
				error: undefined,
				support: undefined,
				outputs: undefined,
				outputBytes: undefined,
				memory: undefined,
				attempts: 0,
				optionOverrides: undefined
			};
			this.#rows.set(id, row);
			this.#runtime.set(id, preferredTarget ? { preferred: preferredTarget } : {});
			this.#order.push(id);
			ids.push(id);
			if (format) this.#assignFormat(id, format);
			else void this.#sniff(id);
		}
		this.#changed();
		return ids;
	}

	// ---- targets and options ----------------------------------------------------------------------------------------

	/** Change one row's converter. Resets a finished row so it can run again. Ignored while converting. */
	setTarget(rowId: string, converterId: string): void {
		const row = this.#rows.get(rowId);
		if (!row || row.status === 'converting' || this.#runtime.get(rowId)?.inFlight) return;
		if (!row.targets.includes(converterId)) return;
		this.#retarget(rowId, converterId);
		this.#changed();
	}

	/** Set the target for every file of `format` that isn't running, and remember it for files added later. */
	setTargetForFormat(format: FormatId, converterId: string): void {
		if (!this.#registry.convertersFor(format).some((s) => s.id === converterId)) return;
		this.#defaults.set(format, converterId);
		this.#opts.onDefaultTargetChange?.(format, converterId);
		for (const id of this.#order) {
			const row = this.#rows.get(id)!;
			if (row.format !== format || row.target === converterId) continue;
			if (row.status === 'converting' || this.#runtime.get(id)?.inFlight) continue;
			this.#retarget(id, converterId);
		}
		this.#changed();
	}

	/**
	 * Change the target remembered for `format` (files added later) without touching rows already in the queue, and
	 * without calling `onDefaultTargetChange` (the caller stored it). `undefined` forgets it, so `defaultTarget` (or the
	 * first converter) applies again.
	 */
	rememberTarget(format: FormatId, converterId: string | undefined): void {
		if (converterId === undefined) this.#defaults.delete(format);
		else if (this.#registry.convertersFor(format).some((s) => s.id === converterId)) this.#defaults.set(format, converterId);
	}

	/** Current (resolved) options for a converter. */
	optionsFor(converterId: string): OptionValues {
		let values = this.#options.get(converterId);
		if (!values) {
			const spec = this.#registry.get(converterId);
			values = spec ? resolveOptions(spec.options, this.#opts.initialOptions?.(converterId) ?? {}).values : {};
			this.#options.set(converterId, values);
		}
		return values;
	}

	/**
	 * The options a row runs with: its converter's options with the row's own overrides on top (resolved against the
	 * schema, so an override the converter doesn't know is dropped). Empty when the row has no target.
	 */
	rowOptions(rowId: string): OptionValues {
		const row = this.#rows.get(rowId);
		return row ? this.#rowOptions(row) : {};
	}

	/**
	 * Set options for a converter. They apply to rows that haven't started yet; memory warnings update now and
	 * support is re-probed shortly after (options can change what the browser must support).
	 */
	setOptions(converterId: string, values: Readonly<Record<string, unknown>>): OptionValues {
		const spec = this.#registry.get(converterId);
		if (!spec) return {};
		const resolved = resolveOptions(spec.options, values).values;
		this.#options.set(converterId, resolved);
		for (const id of this.#order) {
			const row = this.#rows.get(id)!;
			if (row.target !== converterId || row.status === 'converting' || row.status === 'done') continue;
			this.#patch(id, { memory: this.#memoryFor(spec, row) });
			const idle = row.status === 'queued' || row.status === 'probing' || row.status === 'unsupported';
			if (idle && this.#opts.probe !== false && !this.#runtime.get(id)?.inFlight) this.#scheduleReprobe(id);
		}
		this.#changed();
		return resolved;
	}

	// ---- running ------------------------------------------------------------------------------------------------------

	/** Start the given rows (default: every queued row) in queue order. Rows that can't run are skipped. */
	start(rowIds?: readonly string[]): void {
		const wanted = rowIds ? new Set(rowIds) : undefined;
		for (const id of this.#order) {
			if (wanted && !wanted.has(id)) continue;
			const row = this.#rows.get(id)!;
			const rt = this.#runtime.get(id)!;
			if (rt.inFlight || !row.target) continue;
			if (row.status === 'probing') {
				rt.startAfterProbe = true;
				continue;
			}
			if (row.status !== 'queued') continue;
			this.#enqueue(id);
		}
		this.#pump();
		this.#changed();
	}

	/** Cancel one row: drops it from the wait list, or aborts the running job. */
	cancel(rowId: string): void {
		this.#cancel(rowId);
		this.#pump();
		this.#changed();
	}

	/** Cancel everything that is waiting or running. */
	cancelAll(): void {
		for (const id of [...this.#order]) this.#cancel(id);
		this.#pump();
		this.#changed();
	}

	/** Run a failed or cancelled row again (it goes to the back of the line). */
	retry(rowId: string): void {
		const row = this.#rows.get(rowId);
		if (!row || (row.status !== 'failed' && row.status !== 'cancelled')) return;
		if (!row.target) return;
		const rt = this.#runtime.get(rowId);
		if (rt) rt.stallRetried = false;
		this.#patch(rowId, { status: 'queued', error: undefined, progress: undefined, label: undefined });
		this.#enqueue(rowId);
		this.#pump();
		this.#changed();
	}

	/**
	 * Convert one row again with `overrides` merged over its options (on top of any earlier overrides), e.g. a
	 * suggestion's "Read 4 slides with OCR". A running row is cancelled first; a waiting row just picks the new options
	 * up when it starts. The row is re-probed (the overrides can change what's needed) and then run. Overrides apply to
	 * this row only: the converter's options and anything the app persisted stay as they were.
	 */
	rerun(rowId: string, overrides: Readonly<Record<string, OptionValue>> = {}): void {
		const row = this.#rows.get(rowId);
		const rt = this.#runtime.get(rowId);
		const spec = row?.target ? this.#registry.get(row.target) : undefined;
		if (!row || !rt || !spec) return;
		rt.stallRetried = false;
		const known = new Set(spec.options.fields.map((f) => f.id));
		const merged: Record<string, OptionValue> = { ...row.optionOverrides };
		for (const [k, v] of Object.entries(overrides)) if (known.has(k)) merged[k] = v;
		const next = this.#patch(rowId, { optionOverrides: Object.keys(merged).length ? merged : undefined })!;
		this.#patch(rowId, { memory: this.#memoryFor(spec, next) });
		if (this.#active.has(rowId)) {
			rt.restart = true;
			rt.job?.abort();
		} else if (!this.#pending.includes(rowId)) {
			this.#restart(rowId);
		}
		this.#changed();
	}

	/** Remove a row (cancelling it if needed). Its outputs are released. */
	remove(rowId: string): void {
		if (!this.#rows.has(rowId)) return;
		this.#cancel(rowId, true);
		this.#drop(rowId);
		this.#pump();
		this.#changed();
	}

	/** Remove every row. */
	clear(): void {
		for (const id of [...this.#order]) {
			this.#cancel(id, true);
			this.#drop(id);
		}
		this.#changed();
	}

	/** Cancel everything and stop notifying. The executor is not disposed (the app owns it). */
	dispose(): void {
		this.clear();
		this.#disposed = true;
		this.#subscribers.clear();
		this.#listeners.clear();
		if (this.#progressTimer) clearTimeout(this.#progressTimer);
	}

	// ---- internals: rows ------------------------------------------------------------------------------------------------

	#patch(id: string, patch: Partial<Mutable<QueueRow>>): QueueRow | undefined {
		const row = this.#rows.get(id);
		if (!row) return undefined;
		const next = { ...row, ...patch } as QueueRow;
		this.#rows.set(id, next);
		return next;
	}

	#drop(id: string): void {
		this.#rows.delete(id);
		this.#runtime.delete(id);
		const t = this.#reprobeTimers.get(id);
		if (t) clearTimeout(t);
		this.#reprobeTimers.delete(id);
		this.#order = this.#order.filter((x) => x !== id);
	}

	async #sniff(id: string): Promise<void> {
		const row = this.#rows.get(id);
		if (!row) return;
		let format: FormatId | undefined;
		try {
			const head = new Uint8Array(await row.file.slice(0, 64).arrayBuffer());
			format = detectFormat(row.name, row.type, head);
		} catch {
			format = undefined;
		}
		if (!this.#rows.has(id)) return;
		if (format) this.#assignFormat(id, format);
		else {
			const known = knownUnsupported(row.name, row.type);
			this.#patch(id, {
				status: 'unsupported',
				error: known ? { code: 'no-converter', message: notSupportedYet(known.name) } : { code: 'unknown-format', message: UNKNOWN_FORMAT }
			});
		}
		this.#changed();
	}

	#assignFormat(id: string, format: FormatId): void {
		const specs = this.#registry.convertersFor(format);
		const targets = specs.map((s) => s.id);
		if (!targets.length) {
			this.#patch(id, { format, targets, status: 'unsupported', error: { code: 'no-converter', message: notSupportedYet(formatInfo(format).label) } });
			return;
		}
		const rt = this.#runtime.get(id);
		const own = rt?.preferred;
		if (rt) rt.preferred = undefined;
		const remembered = this.#defaults.get(format) ?? this.#opts.defaultTarget?.(format);
		const target = [own, remembered].find((t): t is string => !!t && targets.includes(t)) ?? targets[0]!;
		this.#patch(id, { format, targets });
		this.#retarget(id, target);
	}

	/** Point a row at a converter: reset results, estimate memory, probe support. */
	#retarget(id: string, converterId: string): void {
		const row = this.#rows.get(id)!;
		const spec = this.#registry.get(converterId);
		const rt = this.#runtime.get(id)!;
		rt.probe?.abort();
		rt.probe = undefined;
		this.#patch(id, {
			target: converterId,
			status: 'queued',
			progress: undefined,
			label: undefined,
			error: undefined,
			support: undefined,
			outputs: undefined,
			outputBytes: undefined,
			optionOverrides: undefined,
			memory: spec ? this.#memoryFor(spec, { ...row, support: undefined, optionOverrides: undefined }) : undefined
		});
		if (spec && this.#opts.probe !== false) void this.#probe(id);
	}

	#rowOptions(row: Pick<QueueRow, 'target' | 'optionOverrides'>): OptionValues {
		if (!row.target) return {};
		const base = this.optionsFor(row.target);
		if (!row.optionOverrides) return base;
		const spec = this.#registry.get(row.target);
		return spec ? resolveOptions(spec.options, { ...base, ...row.optionOverrides }).values : base;
	}

	/**
	 * Memory warning for a row: the probe's `peakMemoryBytes` (read from the file header) when it has one, otherwise the
	 * converter's estimate from the file size, the row's options and its format.
	 */
	#memoryFor(spec: AnyConverterSpec, row: Pick<QueueRow, 'size' | 'format' | 'support' | 'target' | 'optionOverrides'>): MemoryWarning | undefined {
		const s = row.support;
		let peak: number | undefined = s && s.kind !== 'unsupported' ? s.peakMemoryBytes : undefined;
		if (peak === undefined) {
			if (!spec.estimatePeakMemory) return undefined;
			try {
				peak = spec.estimatePeakMemory(row.size, this.#rowOptions({ target: spec.id, optionOverrides: row.optionOverrides }), row.format);
			} catch {
				return undefined;
			}
		}
		if (!Number.isFinite(peak) || peak <= 0) return undefined;
		const risk = assessMemory(peak, this.#opts.deviceMemory ?? deviceMemoryBytes());
		if (risk === 'ok') return undefined;
		return {
			risk,
			peakBytes: peak,
			message:
				risk === 'likely-fail'
					? `This file is probably too large for this device (needs about ${formatBytes(peak)} of memory).`
					: `This file may be too large for this device (needs about ${formatBytes(peak)} of memory).`
		};
	}

	#scheduleReprobe(id: string): void {
		const old = this.#reprobeTimers.get(id);
		if (old) clearTimeout(old);
		this.#reprobeTimers.set(
			id,
			setTimeout(() => {
				this.#reprobeTimers.delete(id);
				const row = this.#rows.get(id);
				if (!row || !['queued', 'probing', 'unsupported'].includes(row.status) || this.#runtime.get(id)?.inFlight) return;
				void this.#probe(id);
				this.#changed();
			}, this.#opts.reprobeDelayMs ?? 300)
		);
	}

	async #probe(id: string): Promise<void> {
		const row = this.#rows.get(id);
		const rt = this.#runtime.get(id);
		if (!row?.target || !rt) return;
		rt.probe?.abort();
		const controller = new AbortController();
		rt.probe = controller;
		const converterId = row.target;
		this.#patch(id, { status: 'probing', support: undefined, error: undefined });
		let support: Support | undefined;
		try {
			support = await this.#executor.probe({
				id: `${id}:probe:${this.#nextId++}`,
				converterId,
				input: this.#input(row),
				options: this.#rowOptions(row),
				signal: controller.signal
			});
		} catch {
			// A probe failure isn't a verdict: the row stays queued and the real run reports any error.
			support = undefined;
		}
		if (rt.probe !== controller || controller.signal.aborted) return; // superseded or cancelled
		rt.probe = undefined;
		const current = this.#rows.get(id);
		if (!current || current.target !== converterId) return;
		const spec = this.#registry.get(converterId);
		const memory = spec ? this.#memoryFor(spec, { ...current, support }) : undefined;
		if (support?.kind === 'unsupported') {
			rt.startAfterProbe = false;
			this.#patch(id, { status: 'unsupported', support, memory, error: { code: support.code ?? 'unsupported-browser', message: support.reason } });
		} else {
			this.#patch(id, { status: 'queued', support, memory });
			if (rt.startAfterProbe) {
				rt.startAfterProbe = false;
				this.#enqueue(id);
			}
		}
		this.#pump();
		this.#changed();
	}

	#input(row: QueueRow): InputFile {
		return {
			name: row.name,
			type: row.type,
			size: row.size,
			format: row.format!,
			blob: row.file,
			...(row.relativePath ? { relativePath: row.relativePath } : {})
		};
	}

	// ---- internals: scheduling ----------------------------------------------------------------------------------------------

	#enqueue(id: string): void {
		const rt = this.#runtime.get(id)!;
		rt.inFlight = true;
		this.#pending.push(id);
		this.#cycle.started = true;
	}

	/** Reset an idle row's results and run it again, probing first (see `rerun`). */
	#restart(id: string): void {
		const rt = this.#runtime.get(id);
		if (!rt) return;
		rt.probe?.abort();
		rt.probe = undefined;
		this.#patch(id, { status: 'queued', progress: undefined, label: undefined, error: undefined, support: undefined, outputs: undefined, outputBytes: undefined });
		if (this.#opts.probe === false) {
			this.#enqueue(id);
			this.#pump();
		} else {
			rt.startAfterProbe = true;
			void this.#probe(id);
		}
	}

	#cancel(id: string, removing = false): void {
		const row = this.#rows.get(id);
		const rt = this.#runtime.get(id);
		if (!row || !rt) return;
		rt.startAfterProbe = false;
		rt.restart = false;
		const waiting = this.#pending.indexOf(id);
		if (waiting >= 0) {
			this.#pending.splice(waiting, 1);
			rt.inFlight = false;
			if (!removing) this.#settle(id, { status: 'cancelled', error: undefined, progress: undefined, label: undefined }, 'row-cancelled');
			return;
		}
		if (this.#active.has(id)) {
			rt.job?.abort(); // the run settles as cancelled when the executor rejects
			return;
		}
		if (row.status === 'probing' && removing) rt.probe?.abort();
	}

	#pump(): void {
		const limit = Math.max(1, this.#executor.concurrency);
		while (this.#active.size < limit && this.#pending.length) {
			const id = this.#pending.shift()!;
			void this.#run(id);
		}
		this.#maybeFinished();
	}

	async #run(id: string): Promise<void> {
		const row = this.#rows.get(id);
		const rt = this.#runtime.get(id);
		if (!row?.target || !rt) return;
		const controller = new AbortController();
		rt.job = controller;
		this.#active.add(id);
		const attempts = row.attempts + 1;
		const converterId = row.target;
		const restarting = row.status === 'queued' && rt.stallRetried === true && row.label !== undefined;
		this.#patch(id, { status: 'converting', progress: undefined, label: restarting ? row.label : undefined, error: undefined, outputs: undefined, outputBytes: undefined, attempts });
		this.#changed();
		const stall = this.#opts.stall === false ? undefined : stallLimits(row.size, { ...DEFAULT_STALL, ...this.#opts.stall });
		try {
			const outputs = await this.#executor.run({
				id: `${id}:${attempts}`,
				converterId,
				input: this.#input(row),
				options: this.#rowOptions(row),
				signal: controller.signal,
				onProgress: (fraction, label) => this.#progress(id, controller, fraction, label),
				...(stall ?? {})
			});
			rt.stallRetried = false;
			this.#finish(id, controller, () =>
				this.#settle(
					id,
					{ status: 'done', progress: 1, label: undefined, outputs, outputBytes: outputs.reduce((n, o) => n + o.blob.size, 0) },
					'row-done'
				)
			);
		} catch (e) {
			const err = toRowError(e);
			if (err.code === 'stalled' && !controller.signal.aborted && !rt.stallRetried) {
				// First stall: the executor already replaced the hung worker. Restart this row once, at the front.
				rt.stallRetried = true;
				this.#finish(id, controller, () => {
					this.#patch(id, { status: 'queued', progress: undefined, label: 'No response, restarting…' });
					rt.inFlight = true;
					this.#pending.unshift(id);
				});
				return;
			}
			this.#finish(id, controller, () =>
				err.code === 'cancelled' || controller.signal.aborted
					? this.#settle(id, { status: 'cancelled', progress: undefined, label: undefined }, 'row-cancelled')
					: this.#settle(id, { status: 'failed', progress: undefined, label: undefined, error: err }, 'row-failed')
			);
		}
	}

	#finish(id: string, controller: AbortController, settle: () => void): void {
		this.#active.delete(id);
		const rt = this.#runtime.get(id);
		if (rt && rt.job === controller) {
			rt.job = undefined;
			rt.inFlight = false;
			if (rt.restart) {
				rt.restart = false;
				if (this.#rows.has(id)) this.#restart(id);
			} else if (this.#rows.has(id)) settle();
		}
		this.#pump();
		this.#changed();
	}

	#settle(id: string, patch: Partial<Mutable<QueueRow>>, event: 'row-done' | 'row-failed' | 'row-cancelled'): void {
		const row = this.#patch(id, patch);
		if (!row) return;
		if (event === 'row-done') this.#cycle.done++;
		else if (event === 'row-failed') this.#cycle.failed++;
		else this.#cycle.cancelled++;
		this.#dispatch({ type: event, row });
	}

	#progress(id: string, controller: AbortController, fraction: number, label?: string): void {
		const rt = this.#runtime.get(id);
		if (!rt || rt.job !== controller) return;
		const row = this.#rows.get(id);
		if (!row || row.status !== 'converting') return;
		const f = Math.min(1, Math.max(0, Number.isFinite(fraction) ? fraction : 0));
		if (f === row.progress && label === row.label) return;
		this.#patch(id, { progress: f, label });
		this.#changed(true);
	}

	#maybeFinished(): void {
		if (!this.#cycle.started || this.#pending.length || this.#active.size) return;
		for (const rt of this.#runtime.values()) if (rt.startAfterProbe) return; // a row will start once its probe settles
		const { done, failed, cancelled } = this.#cycle;
		this.#cycle = { done: 0, failed: 0, cancelled: 0, started: false };
		this.#dispatch({ type: 'batch-finished', done, failed, cancelled });
	}

	#dispatch(e: QueueEvent): void {
		for (const fn of this.#listeners) {
			try {
				fn(e);
			} catch (err) {
				queueMicrotask(() => {
					throw err;
				});
			}
		}
	}

	// ---- internals: notifications ------------------------------------------------------------------------------------------

	#changed(progressOnly = false): void {
		this.#snapshot = undefined;
		if (this.#disposed) return;
		if (progressOnly) {
			if (this.#microtaskQueued || this.#progressTimer) return;
			const wait = Math.max(0, this.#notifyMs - (Date.now() - this.#lastNotify));
			this.#progressTimer = setTimeout(() => {
				this.#progressTimer = undefined;
				this.#emit();
			}, wait);
			return;
		}
		if (this.#microtaskQueued) return;
		this.#microtaskQueued = true;
		queueMicrotask(() => {
			if (!this.#microtaskQueued) return;
			this.#microtaskQueued = false;
			if (this.#progressTimer) clearTimeout(this.#progressTimer);
			this.#progressTimer = undefined;
			this.#emit();
		});
	}

	#emit(): void {
		this.#lastNotify = Date.now();
		const snap = this.snapshot;
		for (const fn of this.#subscribers) fn(snap);
	}

	#build(): QueueSnapshot {
		const rows = this.#order.map((id) => this.#rows.get(id)!);
		const c = { total: rows.length, queued: 0, probing: 0, converting: 0, done: 0, failed: 0, cancelled: 0, unsupported: 0, pending: 0, bytes: 0 };
		for (const r of rows) {
			c[r.status]++;
			c.bytes += r.size;
		}
		c.pending = this.#pending.length + this.#active.size;
		return { rows, counts: c, running: c.pending > 0 };
	}
}

function toRowError(e: unknown): RowError {
	if (isConversionError(e)) {
		const c = e as ConversionError;
		return c.detail === undefined ? { code: c.code, message: c.message } : { code: c.code, message: c.message, detail: c.detail };
	}
	const fallback = new ConversionError('internal');
	return { code: 'internal', message: fallback.message, ...(e instanceof Error && e.message ? { detail: e.message } : {}) };
}
