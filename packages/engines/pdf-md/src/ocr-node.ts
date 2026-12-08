/**
 * Node OCR factory (scoring runs and Node tests): tesseract.js's CommonJS build with its Node worker thread, the
 * WASM core from `tesseract.js-core` and language data from `@tesseract.js-data/<lang>` on disk. No network, and
 * no cache files written (`cacheMethod: 'none'`).
 */
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { tesseractEngine, type OcrFactory, type TesseractLib } from './ocr.ts';

export const nodeOcr: OcrFactory = async (lang) => {
	const require = createRequire(import.meta.url);
	const T = require('tesseract.js') as TesseractLib;
	const dataDir = dirname(require.resolve(`@tesseract.js-data/${lang}/package.json`));
	const worker = await T.createWorker(lang, 1, { langPath: join(dataDir, '4.0.0_best_int'), cacheMethod: 'none', gzip: true });
	return tesseractEngine(worker);
};
