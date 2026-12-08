/**
 * Test-only worker: runs the real engines inside a dedicated worker (no DOM), as the app's worker pool does.
 */
import { ConversionError, isConversionError, type InputFile } from '@univerter/core';
import { createGifFramesEngine, createImageEngine } from './engine.ts';
import type { RasterTarget } from './size.ts';

interface Req {
	id: number;
	kind: 'raster' | 'gif';
	target?: RasterTarget;
	input: InputFile;
	options: Record<string, never>;
	cancelAfterLabel?: string;
}

const controllers = new Map<number, AbortController>();

self.onmessage = async (e: MessageEvent<Req | { cancel: number }>) => {
	if ('cancel' in e.data) {
		controllers.get(e.data.cancel)?.abort();
		return;
	}
	const req = e.data;
	const ac = new AbortController();
	controllers.set(req.id, ac);
	const labels: string[] = [];
	const engine = req.kind === 'gif' ? createGifFramesEngine() : createImageEngine(req.target!);
	try {
		const out = await engine.convert(req.input, req.options, {
			signal: ac.signal,
			onProgress: (_f, label) => {
				if (label && labels.at(-1) !== label) {
					labels.push(label);
					(self as unknown as Worker).postMessage({ id: req.id, progress: label });
				}
			},
			throwIfAborted: () => {
				if (ac.signal.aborted) throw new ConversionError('cancelled');
			}
		});
		(self as unknown as Worker).postMessage({ id: req.id, ok: true, out, labels, hasDocument: typeof document !== 'undefined' });
	} catch (err) {
		(self as unknown as Worker).postMessage({ id: req.id, ok: false, code: isConversionError(err) ? (err as ConversionError).code : 'thrown', message: String((err as Error)?.message ?? err) });
	} finally {
		controllers.delete(req.id);
	}
};
