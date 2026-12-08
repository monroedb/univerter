import { ConversionError, isConversionError, type ErrorCode } from '@univerter/core';

const MEMORY = /out of memory|OOM|Cannot enlarge memory|memory access out of bounds|allocation failed|Array buffer allocation|invalid array length|could not allocate|maximum call stack/i;

export const messageOf = (e: unknown) => (e instanceof Error ? e.message : typeof e === 'string' ? e : String(e ?? ''));

export function isMemoryError(e: unknown): boolean {
	if (e instanceof RangeError) return true;
	const name = typeof e === 'object' && e !== null ? String((e as { name?: unknown }).name ?? '') : '';
	if (name === 'QuotaExceededError') return true;
	return MEMORY.test(messageOf(e));
}

/** Map anything thrown by a codec to a readable ConversionError. */
export function toConversionError(e: unknown, code: ErrorCode, message?: string): ConversionError {
	if (isConversionError(e)) return e as ConversionError;
	const name = typeof e === 'object' && e !== null ? String((e as { name?: unknown }).name ?? '') : '';
	if (name === 'AbortError') return new ConversionError('cancelled');
	if (isMemoryError(e)) return new ConversionError('out-of-memory', undefined, { detail: messageOf(e), cause: e });
	return new ConversionError(code, message, { detail: messageOf(e) || undefined, cause: e } as { detail?: string; cause?: unknown });
}

/** A promise that rejects with `cancelled` as soon as `signal` aborts. */
export function abortable<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
	if (signal.aborted) return Promise.reject(new ConversionError('cancelled'));
	return new Promise<T>((resolve, reject) => {
		const onAbort = () => reject(new ConversionError('cancelled'));
		signal.addEventListener('abort', onAbort, { once: true });
		p.then(
			(v) => (signal.removeEventListener('abort', onAbort), resolve(v)),
			(e) => (signal.removeEventListener('abort', onAbort), reject(e))
		);
	});
}
