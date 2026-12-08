/**
 * EngineHost runs conversions against a registry: it lazy-loads and caches engines, resolves options, wires
 * progress and cancellation, validates outputs and turns every failure into a SerializedError. It is used both
 * inside workers (worker-runtime.ts) and on the main thread (MainThreadExecutor), so both paths behave the same.
 */
import type { AnyConverterSpec, ConvertContext, Engine, InputFile, OutputFile, Suggestion, Support } from './converter.ts';
import { ConversionError, toSerializedError, type SerializedError } from './errors.ts';
import { sanitizeRelativePath } from './naming.ts';
import { resolveOptions } from './options.ts';
import type { Registry } from './registry.ts';

export interface RunRequest {
	readonly jobId: string;
	readonly converterId: string;
	readonly input: InputFile;
	/** Raw option values; resolved against the converter's schema before the engine sees them. */
	readonly options?: Readonly<Record<string, unknown>>;
}

export type RunResult = { readonly ok: true; readonly outputs: OutputFile[] } | { readonly ok: false; readonly error: SerializedError };
export type ProbeResult = { readonly ok: true; readonly support: Support } | { readonly ok: false; readonly error: SerializedError };
export type ProgressFn = (fraction: number, label?: string) => void;

/** Minimum interval between progress messages (they cross a thread boundary). */
export const PROGRESS_INTERVAL_MS = 50;

/**
 * Throttled, clamped, monotonic progress. The first and the final (1.0) reports always go through, and a label
 * change is sent immediately so "Page 3 of 40" never lags behind.
 */
export function throttleProgress(cb: ProgressFn, intervalMs = PROGRESS_INTERVAL_MS): ProgressFn & { flush(): void } {
	let last = -1;
	let lastSent = 0;
	let lastLabel: string | undefined;
	let pending: { f: number; label: string | undefined } | undefined;
	const send = (f: number, label: string | undefined) => {
		lastSent = Date.now();
		lastLabel = label;
		pending = undefined;
		cb(f, label);
	};
	const fn = (fraction: number, label?: string) => {
		const f = Math.min(1, Math.max(last, Number.isFinite(fraction) ? fraction : 0, 0));
		last = f;
		if (lastSent === 0 || f === 1 || label !== lastLabel || Date.now() - lastSent >= intervalMs) send(f, label);
		else pending = { f, label };
	};
	fn.flush = () => {
		if (pending) send(pending.f, pending.label);
	};
	return fn;
}

export class EngineHost {
	readonly #registry: Registry;
	readonly #engines = new Map<string, Promise<Engine>>();
	readonly #running = new Map<string, AbortController>();

	constructor(registry: Registry) {
		this.#registry = registry;
	}

	/** Ids of converters whose engine is already loaded here (used by the pool to prefer warm workers). */
	warmConverters(): string[] {
		return [...this.#engines.keys()];
	}

	async run(req: RunRequest, onProgress: ProgressFn = () => {}): Promise<RunResult> {
		const controller = new AbortController();
		this.#running.set(req.jobId, controller);
		const progress = throttleProgress(onProgress);
		try {
			const spec = this.#spec(req.converterId);
			if (req.input.size === 0) throw new ConversionError('empty-input');
			const engine = await this.#load(spec);
			const { values } = resolveOptions(spec.options, req.options);
			const warnings: string[] = [];
			const suggestions: Suggestion[] = [];
			const ctx: ConvertContext = {
				signal: controller.signal,
				onProgress: progress,
				throwIfAborted() {
					if (controller.signal.aborted) throw new ConversionError('cancelled');
				},
				warn(message) {
					const m = String(message).trim();
					if (m && warnings.length < 20 && !warnings.includes(m)) warnings.push(m);
				},
				suggest(s) {
					if (s && s.id && suggestions.length < 5 && !suggestions.some((x) => x.id === s.id)) {
						suggestions.push({ id: s.id, message: s.message, actionLabel: s.actionLabel, options: { ...s.options } });
					}
				}
			};
			ctx.throwIfAborted();
			const outputs = await engine.convert(req.input, values, ctx);
			ctx.throwIfAborted();
			const checked = attachNotes(validateOutputs(outputs, spec), warnings, suggestions);
			progress(1);
			return { ok: true, outputs: checked };
		} catch (e) {
			return { ok: false, error: toSerializedError(e, controller.signal.aborted) };
		} finally {
			this.#running.delete(req.jobId);
		}
	}

	async probe(req: RunRequest): Promise<ProbeResult> {
		const controller = new AbortController();
		this.#running.set(req.jobId, controller);
		try {
			const spec = this.#spec(req.converterId);
			if (spec.available) {
				const env = await spec.available();
				if (env.kind !== 'native') return { ok: true, support: env };
			}
			const engine = await this.#load(spec);
			if (!engine.probe) return { ok: true, support: { kind: 'native' } };
			const { values } = resolveOptions(spec.options, req.options);
			return { ok: true, support: await engine.probe(req.input, values, { signal: controller.signal }) };
		} catch (e) {
			return { ok: false, error: toSerializedError(e, controller.signal.aborted) };
		} finally {
			this.#running.delete(req.jobId);
		}
	}

	/** Cooperative cancel: aborts the job's signal. Engines are expected to stop promptly. */
	cancel(jobId: string): boolean {
		const c = this.#running.get(jobId);
		c?.abort();
		return c !== undefined;
	}

	#spec(id: string): AnyConverterSpec {
		const spec = this.#registry.get(id);
		if (!spec) throw new ConversionError('unsupported-input', undefined, { detail: `unknown converter "${id}"` });
		return spec;
	}

	#load(spec: AnyConverterSpec): Promise<Engine> {
		let p = this.#engines.get(spec.id);
		if (!p) {
			p = spec.engine().catch((cause: unknown) => {
				this.#engines.delete(spec.id); // allow a retry (e.g. after coming back online)
				if (cause instanceof ConversionError) throw cause;
				throw new ConversionError('engine-load-failed', undefined, { detail: String((cause as Error)?.message ?? cause), cause });
			});
			this.#engines.set(spec.id, p);
		}
		return p;
	}
}

/** Put the engine's warnings and suggestions on the primary output (the first one marked primary, else the first). */
function attachNotes(outputs: OutputFile[], warnings: string[], suggestions: Suggestion[]): OutputFile[] {
	if (warnings.length === 0 && suggestions.length === 0) return outputs;
	const i = Math.max(0, outputs.findIndex((o) => o.primary));
	return outputs.map((o, j) =>
		j === i
			? { ...o, ...(warnings.length ? { notes: [...warnings] } : {}), ...(suggestions.length ? { suggestions: [...suggestions] } : {}) }
			: o
	);
}

function validateOutputs(outputs: unknown, spec: AnyConverterSpec): OutputFile[] {
	if (!Array.isArray(outputs) || outputs.length === 0) {
		throw new ConversionError('internal', undefined, { detail: `engine "${spec.id}" returned no output` });
	}
	return outputs.map((o: OutputFile, i) => {
		if (!o || !(o.blob instanceof Blob) || typeof o.path !== 'string') {
			throw new ConversionError('internal', undefined, { detail: `engine "${spec.id}" returned an invalid output #${i}` });
		}
		const path = sanitizeRelativePath(o.path);
		if (!path) throw new ConversionError('internal', undefined, { detail: `engine "${spec.id}" returned an empty path` });
		return { ...o, path, type: o.type || o.blob.type || 'application/octet-stream' };
	});
}
