/// <reference lib="webworker" />
// Test harness only (not shipped): runs one conversion inside a dedicated module worker, like the app's worker pool.
import { ConversionError, defaultOptions, type InputFile } from '@univerter/core';
import { specs } from './specs.ts';

self.onmessage = async (e: MessageEvent<{ id: string; file: InputFile; options?: Record<string, unknown> }>) => {
	const { id, file, options } = e.data;
	try {
		const s = specs.find((x) => x.id === id)!;
		const engine = await s.engine();
		const ac = new AbortController();
		const probe = await engine.probe!(file, { ...defaultOptions(s.options), ...options }, { signal: ac.signal });
		const out = await engine.convert(file, { ...defaultOptions(s.options), ...options }, {
			onProgress() {},
			signal: ac.signal,
			throwIfAborted() {
				if (ac.signal.aborted) throw new ConversionError('cancelled');
			}
		});
		self.postMessage({ ok: true, probe, path: out[0]!.path, type: out[0]!.type, blob: out[0]!.blob, inWorker: typeof document === 'undefined' });
	} catch (err) {
		self.postMessage({ ok: false, error: String((err as Error).message ?? err), code: (err as ConversionError).code });
	}
};
