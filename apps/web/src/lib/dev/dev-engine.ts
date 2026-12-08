// Engine for the dev-only test converter (see dev-converters.ts).
import { ConversionError, replaceExtension, type Engine } from '@univerter/core';

const sleep = (ms: number, signal: AbortSignal) =>
	new Promise<void>((resolve, reject) => {
		const t = setTimeout(resolve, ms);
		signal.addEventListener('abort', () => (clearTimeout(t), reject(new ConversionError('cancelled'))), { once: true });
	});

/** Outcome picked from the file name, so one batch can mix successes and failures (tests, manual QA). */
function byName(name: string): string {
	const n = name.toLowerCase();
	if (n.includes('fail')) return 'corrupt';
	if (n.includes('locked')) return 'password';
	if (n.includes('crash')) return 'throw';
	if (n.includes('multi')) return 'multi';
	return 'ok';
}

export const devEngine: Engine = {
	/**
	 * Probe by file name, to exercise every row state: "damaged" → damaged file, "alien" → this tool can't take it,
	 * "oldbrowser" → this browser can't, "huge" → reports a 64 GB peak (memory warning).
	 */
	async probe(input) {
		const n = input.name.toLowerCase();
		if (n.includes('damaged')) return { kind: 'unsupported', code: 'corrupt-input', reason: 'The end of this file is missing (it may not have finished downloading).' };
		if (n.includes('alien')) return { kind: 'unsupported', code: 'unsupported-input', reason: 'The test converter only takes files without "alien" in the name.' };
		if (n.includes('oldbrowser')) return { kind: 'unsupported', reason: "This browser can't run the test converter. Try a recent Chrome, Edge or Firefox." };
		if (n.includes('huge')) return { kind: 'native', peakMemoryBytes: 64 * 1024 ** 3 };
		return { kind: 'native' };
	},

	async convert(input, options, ctx) {
		// "hang" → never finishes and never reports progress, ignoring cancel (a hung engine, for the stall watchdog).
		if (options.outcome === 'by-name' && input.name.toLowerCase().includes('hang')) await new Promise<never>(() => {});
		const steps = 20;
		const slow = input.name.toLowerCase().includes('slow') ? 20 : 1;
		const total = Math.max(0, Number(options.seconds) * 1000 * slow);
		for (let i = 1; i <= steps; i++) {
			await sleep(total / steps, ctx.signal);
			ctx.onProgress(i / steps, `Step ${i} of ${steps}`);
		}
		const outcome =
			options.outcome === 'random' ? (Math.random() < 0.25 ? 'corrupt' : 'ok') : options.outcome === 'by-name' ? byName(input.name) : options.outcome;
		if (outcome === 'corrupt') throw new ConversionError('corrupt-input');
		if (outcome === 'password') throw new ConversionError('password-protected');
		if (outcome === 'throw') throw new Error('Simulated bug in an engine');
		// "suggest" → a one-click follow-up (only on the first, by-name run: the re-run sets outcome "ok").
		const n = input.name.toLowerCase();
		if (options.outcome === 'by-name' && n.includes('suggest')) {
			ctx.suggest?.({ id: 'dev-more', message: 'This could be better.', actionLabel: 'Try again better', options: { outcome: 'ok' } });
		}
		// "warn" → two warnings, "warnmany" → four (the row collapses them).
		if (n.includes('warn')) {
			ctx.warn?.('Page 4 was scaled down to fit in memory.');
			ctx.warn?.('2 characters have no matching glyph and were replaced.');
			if (n.includes('warnmany')) {
				ctx.warn?.('Slide 7 has speaker notes; they were left out.');
				ctx.warn?.('An embedded video on slide 9 was skipped.');
			}
		}
		const head = new Uint8Array(await input.blob.slice(0, 16).arrayBuffer());
		const report = [
			'Dev test conversion (not a real converter)',
			`name: ${input.name}`,
			`path: ${input.relativePath ?? ''}`,
			`format: ${input.format}`,
			`size: ${input.size} bytes`,
			`first bytes: ${[...head].map((b) => b.toString(16).padStart(2, '0')).join(' ')}`,
			`options: ${JSON.stringify(options)}`
		].join('\n');
		const main = { path: replaceExtension(input.name, 'txt'), type: 'text/plain', blob: new Blob([report], { type: 'text/plain' }), primary: true };
		if (outcome !== 'multi') return [main];
		return [main, { path: 'extra/notes.md', type: 'text/markdown', blob: new Blob([`# Notes for ${input.name}\n`], { type: 'text/markdown' }) }];
	}
};
