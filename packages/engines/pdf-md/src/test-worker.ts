/**
 * Test-only worker: runs the real PDF engine inside a dedicated module worker (no DOM), as the app's worker pool
 * does. Assets come from node_modules through the test server; every message this worker sends is `{ id, … }`, so
 * the page can tell any foreign message (pdf.js or tesseract.js talking on our `self`) apart.
 */
import { ConversionError, isConversionError, type InputFile, type Suggestion } from '@univerter/core';
import { configurePdfEngine, createPdfEngine, type PdfEngineConfig } from './engine.ts';

interface Req {
	id: number;
	target: 'md' | 'txt';
	input: InputFile;
	options: Record<string, unknown>;
	/** Asset URLs (node_modules through the test server), resolved by the page. */
	config: PdfEngineConfig;
}

const post = (m: object) => (self as unknown as Worker).postMessage(m);

self.onmessage = async (e: MessageEvent<Req>) => {
	const req = e.data;
	if (typeof req?.id !== 'number') return;
	configurePdfEngine(req.config);
	const labels: string[] = [];
	const suggestions: Suggestion[] = [];
	const warnings: string[] = [];
	const ac = new AbortController();
	try {
		const out = await createPdfEngine(req.target).convert(req.input, req.options as never, {
			signal: ac.signal,
			onProgress: (_f, label) => {
				if (label && labels.at(-1) !== label) labels.push(label);
			},
			throwIfAborted: () => {
				if (ac.signal.aborted) throw new ConversionError('cancelled');
			},
			suggest: (s) => suggestions.push(s),
			warn: (w) => warnings.push(w)
		});
		const files = await Promise.all(out.map(async (f) => ({ path: f.path, type: f.type, primary: !!f.primary, size: f.blob.size, text: f.type.startsWith('text/') ? await f.blob.text() : '', head: [...new Uint8Array(await f.blob.slice(0, 8).arrayBuffer())] })));
		post({ id: req.id, ok: true, files, labels, suggestions, warnings, hasDocument: typeof document !== 'undefined' });
	} catch (err) {
		post({ id: req.id, ok: false, code: isConversionError(err) ? (err as ConversionError).code : 'thrown', message: String((err as Error)?.message ?? err) });
	}
};
