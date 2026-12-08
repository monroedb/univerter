/**
 * Readable, typed conversion errors. A failure in one file never kills the batch, and every failure the user
 * sees says what happened in plain words ("This PDF is password-protected", never `undefined`).
 */

export type ErrorCode =
	| 'unsupported-input' // we can't read this file / format
	| 'unsupported-browser' // this browser lacks a needed capability (and no fallback engine exists)
	| 'password-protected'
	| 'corrupt-input'
	| 'empty-input'
	| 'too-large' // refused up front because it would not fit in memory
	| 'out-of-memory' // ran out of memory while converting
	| 'invalid-options'
	| 'cancelled'
	| 'timeout'
	| 'engine-load-failed' // the engine's code or WASM could not be loaded (e.g. offline before first use)
	| 'worker-crashed'
	| 'stalled' // no progress for too long, even after the queue restarted it once on a fresh worker
	| 'not-implemented'
	| 'internal';

export const ERROR_MESSAGES: Readonly<Record<ErrorCode, string>> = {
	'unsupported-input': "This file can't be converted by this tool.",
	'unsupported-browser': "Your browser can't do this conversion. Try a recent Chrome, Edge or Firefox.",
	'password-protected': 'This file is password-protected.',
	'corrupt-input': 'This file looks damaged or incomplete.',
	'empty-input': 'This file is empty.',
	'too-large': 'This file is probably too large for this device.',
	'out-of-memory': 'Your device ran out of memory while converting this file.',
	'invalid-options': 'Some options are not valid.',
	cancelled: 'Cancelled.',
	timeout: 'This conversion took too long and was stopped.',
	'engine-load-failed': "The converter couldn't be loaded. If you're offline, connect once so it can be saved for offline use.",
	'worker-crashed': 'The converter stopped unexpectedly.',
	stalled: 'This file stopped responding, even after a restart. Try again.',
	'not-implemented': "This converter isn't available yet.",
	internal: 'Something went wrong while converting this file.'
};

export interface SerializedError {
	readonly code: ErrorCode;
	/** User-facing sentence. */
	readonly message: string;
	/** Optional technical detail for a "details" disclosure (never file contents). */
	readonly detail?: string;
}

export class ConversionError extends Error {
	override readonly name = 'ConversionError';
	readonly code: ErrorCode;
	readonly detail?: string;

	constructor(code: ErrorCode, message?: string, options?: { detail?: string; cause?: unknown }) {
		super(message ?? ERROR_MESSAGES[code], options?.cause === undefined ? undefined : { cause: options.cause });
		this.code = code;
		if (options?.detail !== undefined) this.detail = options.detail;
	}

	toJSON(): SerializedError {
		return this.detail === undefined
			? { code: this.code, message: this.message }
			: { code: this.code, message: this.message, detail: this.detail };
	}
}

export function isConversionError(e: unknown): e is ConversionError {
	return e instanceof ConversionError || (typeof e === 'object' && e !== null && (e as { name?: unknown }).name === 'ConversionError');
}

/** Map anything thrown by an engine to a SerializedError that can cross the worker boundary. */
export function toSerializedError(e: unknown, aborted = false): SerializedError {
	if (isConversionError(e)) {
		const c = e as ConversionError;
		return c.detail === undefined ? { code: c.code, message: c.message } : { code: c.code, message: c.message, detail: c.detail };
	}
	const name = typeof e === 'object' && e !== null ? String((e as { name?: unknown }).name ?? '') : '';
	const msg = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
	if (aborted || name === 'AbortError') return { code: 'cancelled', message: ERROR_MESSAGES.cancelled };
	if (name === 'TimeoutError') return { code: 'timeout', message: ERROR_MESSAGES.timeout };
	if (
		e instanceof RangeError && /allocation|out of memory|invalid array length|buffer/i.test(msg) ||
		/out of memory|OOM|Cannot enlarge memory|memory access out of bounds/i.test(msg)
	) {
		return { code: 'out-of-memory', message: ERROR_MESSAGES['out-of-memory'], detail: msg };
	}
	return msg ? { code: 'internal', message: ERROR_MESSAGES.internal, detail: msg } : { code: 'internal', message: ERROR_MESSAGES.internal };
}

export function fromSerializedError(s: SerializedError): ConversionError {
	return new ConversionError(s.code, s.message, s.detail === undefined ? undefined : { detail: s.detail });
}
