/**
 * The PDF engine's own output in Node (same `convertPdf` code as the app's worker, pdf.js legacy build, tesseract.js
 * for Node), as the reference the app's output must equal byte for byte. The app adds the worker, the pool, options
 * plumbing and the download; any difference from this is an app or browser problem, while a difference between this
 * and a fixture's `.expected.md` is the engine's own (reported, never "fixed" in the test).
 * Cached per test worker process.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './cases';

type Mode = { target: 'md' | 'txt'; ocr?: 'off' | 'ask' | 'always'; images?: boolean; flavor?: 'gfm' | 'commonmark'; pageBreaks?: 'none' | 'hr'; pages?: string };
interface NodeResult {
	text: string;
	images: { path: string; bytes: Uint8Array }[];
}

const pdfjsDir = join(ROOT, 'node_modules/pdfjs-dist/');
const assets = { cMapUrl: pdfjsDir + 'cmaps/', standardFontDataUrl: pdfjsDir + 'standard_fonts/', wasmUrl: pdfjsDir + 'wasm/', iccUrl: pdfjsDir + 'iccs/' };
const cache = new Map<string, Promise<NodeResult>>();

async function load() {
	const [{ convertPdf }, { nodeOcr }, { nodeCanvas }, pdfjs] = await Promise.all([
		import('../../../../packages/engines/pdf-md/src/convert.ts'),
		import('../../../../packages/engines/pdf-md/src/ocr-node.ts'),
		import('../../../../packages/engines/pdf-md/src/render-node.ts'),
		import(pdfjsDir + 'legacy/build/pdf.mjs')
	]);
	return { convertPdf, nodeOcr, nodeCanvas, pdfjs };
}
let mods: ReturnType<typeof load> | undefined;

/** The engine's output for a PDF under fixtures/ in Node. */
export function nodeConvert(fixturePath: string, mode: Mode): Promise<NodeResult> {
	const key = `${fixturePath} ${JSON.stringify(mode)}`;
	let hit = cache.get(key);
	if (!hit) {
		hit = (async () => {
			const { convertPdf, nodeOcr, nodeCanvas, pdfjs } = await (mods ??= load());
			const bytes = new Uint8Array(readFileSync(join(ROOT, 'fixtures', fixturePath)));
			const r = await convertPdf(pdfjs as never, bytes, {
				target: mode.target,
				assets,
				ocr: mode.ocr ?? 'off',
				ocrLanguage: 'eng',
				...(mode.ocr === 'always' ? { ocrEngine: nodeOcr } : {}),
				// Images on: rendered regions need a canvas (the app's worker has OffscreenCanvas; Node gets @napi-rs/canvas).
				...(mode.images ? { images: true, canvas: nodeCanvas } : {}),
				...(mode.flavor ? { flavor: mode.flavor } : {}),
				...(mode.pageBreaks ? { pageBreaks: mode.pageBreaks } : {}),
				...(mode.pages ? { pages: mode.pages } : {})
			} as never);
			return { text: r.text as string, images: ((r as { images?: NodeResult['images'] }).images ?? []) as NodeResult['images'] };
		})();
		cache.set(key, hit);
	}
	return hit;
}
