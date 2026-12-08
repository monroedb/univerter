/**
 * OCR start-up can't hang (D15, D25: a batch stall seen in Firefox): tesseract.js 7 swallows errors
 * while loading the language data or initialising, so createWorker() never settles. startTesseract() turns them into a
 * rejection, and reports start-up steps (so a slow but healthy first download shows progress).
 */
import { describe, expect, it } from 'vitest';
import { ocrStep, startTesseract, startTesseractWithRetry, tesseractEngine, type TesseractLib, type TesseractListener } from './ocr.ts';

type Opts = { logger: (m: { status?: string; progress?: number }) => void; errorHandler: (e: unknown) => void };

/** A fake tesseract.js whose createWorker behaves like the real one on a failed language-data download: it reports the
 * error to `errorHandler` and its own promise never settles. */
const hangingOnError = (err: string): TesseractLib => ({
	createWorker: (_lang, _oem, options) => {
		const o = options as Opts;
		setTimeout(() => {
			o.logger({ status: 'loading tesseract core', progress: 1 });
			o.logger({ status: 'loading language traineddata', progress: 0.4 });
			o.errorHandler(err);
		}, 5);
		return new Promise(() => {}); // never settles, as in tesseract.js 7
	}
});

describe('OCR start-up', () => {
	it('a start-up error rejects instead of hanging, with the steps reported first', async () => {
		const steps: string[] = [];
		await expect(startTesseract(hangingOnError('NetworkError when attempting to fetch resource.'), 'eng', {}, (s) => steps.push(s))).rejects.toThrow(
			/OCR start-up failed: NetworkError/
		);
		expect(steps).toEqual(['engine', 'language data 40%']);
	});

	it('a healthy start resolves, and later (recognition) progress is not reported as a start-up step', async () => {
		const steps: string[] = [];
		let opts!: Opts;
		const worker = { recognize: async () => ({ data: {} }), terminate: async () => {} };
		const T: TesseractLib = {
			createWorker: async (_l, _o, options) => {
				opts = options as Opts;
				opts.logger({ status: 'initializing api', progress: 1 });
				return worker as never;
			}
		};
		await expect(startTesseract(T, 'eng', {}, (s) => steps.push(s))).resolves.toBe(worker);
		opts.logger({ status: 'loading language traineddata', progress: 0.5 }); // after start-up: ignored
		opts.errorHandler('a recognition error'); // after start-up: the job's own promise rejects; not ours
		expect(steps).toEqual(['starting']);
	});

	it('maps tesseract statuses to short steps', () => {
		expect(ocrStep({ status: 'loading tesseract core', progress: 0 })).toBe('engine');
		expect(ocrStep({ status: 'loading language traineddata', progress: 0.25 })).toBe('language data 25%');
		expect(ocrStep({ status: 'initializing tesseract', progress: 1 })).toBe('starting');
		expect(ocrStep({ status: 'recognizing text', progress: 0.5 })).toBeUndefined();
	});

	it('retries start-up once: a one-off failure still gives a working OCR engine; two failures are reported', async () => {
		const worker = { recognize: async () => ({ data: {} }), terminate: async () => {} };
		let calls = 0;
		const failOnce: TesseractLib = {
			createWorker: (lang, oem, options) => (++calls === 1 ? hangingOnError('NetworkError').createWorker(lang, oem, options) : Promise.resolve(worker as never))
		};
		const steps: string[] = [];
		await expect(startTesseractWithRetry(failOnce, 'eng', {}, (s) => steps.push(s), 1)).resolves.toBe(worker);
		expect(calls).toBe(2);
		expect(steps).toContain('retrying');
		await expect(startTesseractWithRetry(hangingOnError('NetworkError'), 'eng', {}, undefined, 1)).rejects.toThrow(/OCR start-up failed/);
	});

	it('recognition progress after start-up reaches onActivity (heartbeats for the stall watchdog), and stops when cleared', async () => {
		let opts!: Opts;
		const worker = { recognize: async () => ({ data: {} }), terminate: async () => {} };
		const T: TesseractLib = { createWorker: async (_l, _o, options) => ((opts = options as Opts), worker as never) };
		const listener: TesseractListener = {};
		const engine = tesseractEngine(await startTesseract(T, 'eng', {}, undefined, listener), listener);
		const beats: number[] = [];
		engine.onActivity?.((f) => beats.push(f));
		opts.logger({ status: 'recognizing text', progress: 0.25 });
		opts.logger({ status: 'initializing api', progress: 1 }); // not a recognition message
		opts.logger({ status: 'recognizing text', progress: 0.5 });
		engine.onActivity?.(undefined);
		opts.logger({ status: 'recognizing text', progress: 0.75 });
		expect(beats).toEqual([0.25, 0.5]);
	});
});
