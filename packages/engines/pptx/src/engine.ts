/**
 * PowerPoint → Markdown / Text engine (D23). Runs in the app's conversion Web Worker. Reads the .pptx's XML with
 * fflate + fast-xml-parser (no DOM needed); OCR is the PDF engine's tesseract.js setup, self-hosted and imported only
 * when OCR actually runs. Nothing touches the network.
 */
import { ConversionError, replaceExtension, type ConvertContext, type Engine, type InputFile, type OptionValues } from '@univerter/core';
import { browserOcr, ocrMode, type OcrFactory } from '@univerter/engine-pdf-md/shared';
import { convertPptx, type Flavor } from './convert.ts';
import { browserDecoder, type ImageDecoder } from './images.ts';
import { PPT_MESSAGE } from './messages.ts';

export interface PptxEngineConfig {
	/** Replace the OCR engine (tests). */
	ocrEngine?: OcrFactory;
	decodeImage?: ImageDecoder;
}

let overrides: PptxEngineConfig = {};

/** Test hooks; OCR asset paths are the PDF engine's (`configurePdfEngine({ ocr })`). */
export function configurePptxEngine(config: PptxEngineConfig): void {
	overrides = { ...overrides, ...config };
}

const str = (v: unknown, d: string) => (typeof v === 'string' ? v : d);

export function createPptxEngine(target: 'md' | 'txt'): Engine {
	return {
		async convert(input: InputFile, options: OptionValues, ctx: ConvertContext) {
			ctx.throwIfAborted();
			const data = new Uint8Array(await input.blob.arrayBuffer());
			ctx.throwIfAborted();
			const result = await convertPptx(data, {
				target,
				flavor: str(options.flavor, 'gfm') as Flavor,
				images: target === 'md' && options.images === true,
				notes: options.notes !== 'omit',
				ocr: ocrMode(options.ocr),
				ocrLanguage: str(options.ocrLanguage, 'eng'),
				ocrEngine: overrides.ocrEngine ?? browserOcr,
				decodeImage: overrides.decodeImage ?? browserDecoder,
				signal: ctx.signal,
				onProgress: (f, label) => ctx.onProgress(f, label),
				onWarn: (m) => ctx.warn?.(m),
				onSuggest: (s) => ctx.suggest?.({ id: 'pptx-ocr', message: s.message, actionLabel: s.actionLabel, options: s.options })
			});
			ctx.throwIfAborted();
			const type = target === 'md' ? 'text/markdown' : 'text/plain';
			const main = { path: replaceExtension(input.name, target), type, blob: new Blob([result.text], { type: `${type};charset=utf-8` }), primary: true };
			return [main, ...result.images.map((f) => ({ path: f.path, type: f.type, blob: new Blob([f.bytes as BlobPart], { type: f.type }) }))];
		}
	};
}

/** .ppt never converts: its spec reports it unsupported before this runs; this is the backstop. */
export const pptEngine: Engine = {
	async convert() {
		throw new ConversionError('unsupported-input', PPT_MESSAGE);
	}
};
