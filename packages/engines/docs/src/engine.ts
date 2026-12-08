/**
 * Documents engine (everything except PDF → Markdown/Text): DOCX/HTML → Markdown, Markdown → HTML/PDF,
 * PDF → PNG/JPG. Runs in a Web Worker. Each conversion lazily imports only its own libraries, so converting
 * Markdown → HTML never downloads pdf.js or pdfmake.
 */
import { ConversionError, replaceExtension, splitName, type ConvertContext, type Engine, type InputFile, type OptionValues, type OutputFile } from '@univerter/core';

export type DocsConversion = 'docx-to-md' | 'html-to-md' | 'md-to-html' | 'md-to-pdf' | 'pdf-to-png' | 'pdf-to-jpg';
type Flavor = 'gfm' | 'commonmark';

const str = (o: OptionValues, k: string, d: string) => (typeof o[k] === 'string' ? (o[k] as string) : d);
const bool = (o: OptionValues, k: string, d: boolean) => (typeof o[k] === 'boolean' ? (o[k] as boolean) : d);
const num = (o: OptionValues, k: string, d: number) => (typeof o[k] === 'number' ? (o[k] as number) : Number(o[k] ?? d) || d);
const flavorOf = (o: OptionValues): Flavor => (str(o, 'flavor', 'gfm') === 'commonmark' ? 'commonmark' : 'gfm');

async function bytesOf(input: InputFile): Promise<Uint8Array> {
	if (input.size === 0) throw new ConversionError('empty-input');
	return new Uint8Array(await input.blob.arrayBuffer());
}

async function textOf(input: InputFile): Promise<string> {
	const bytes = await bytesOf(input);
	const { decodeHtml } = await import('./dom.ts');
	// Same BOM/charset handling as HTML; Markdown has no meta tag, so this is BOM-aware UTF-8.
	return decodeHtml(bytes);
}

const md = (path: string, text: string): OutputFile => ({ path, type: 'text/markdown', blob: new Blob([text], { type: 'text/markdown' }) });

async function convert(kind: DocsConversion, input: InputFile, o: OptionValues, ctx: ConvertContext): Promise<OutputFile[]> {
	ctx.throwIfAborted();
	switch (kind) {
		case 'html-to-md': {
			ctx.onProgress(0.1, 'Reading HTML');
			const { convertHtmlToMarkdown } = await import('./html-to-md.ts');
			const text = await convertHtmlToMarkdown(await bytesOf(input), flavorOf(o));
			ctx.onProgress(1);
			return [md(replaceExtension(input.name, 'md'), text)];
		}
		case 'docx-to-md': {
			ctx.onProgress(0.1, 'Reading Word document');
			const { docxToMarkdown } = await import('./docx-to-md.ts');
			const withImages = bool(o, 'images', false);
			const result = await docxToMarkdown(await bytesOf(input), { flavor: flavorOf(o), images: withImages, signal: ctx.signal });
			ctx.onProgress(0.9, 'Writing Markdown');
			const outputs: OutputFile[] = [{ ...md(replaceExtension(input.name, 'md'), result.markdown), ...(result.images.length ? { primary: true } : {}) }];
			for (const img of result.images) outputs.push({ path: img.path, type: img.type, blob: new Blob([img.bytes as Uint8Array<ArrayBuffer>], { type: img.type }) });
			ctx.onProgress(1);
			return outputs;
		}
		case 'md-to-html': {
			const text = await textOf(input);
			ctx.onProgress(0.3, 'Converting');
			const { markdownToHtml } = await import('./md-to-html.ts');
			const html = markdownToHtml(text, {
				flavor: flavorOf(o),
				standalone: bool(o, 'standalone', true),
				fallbackTitle: splitName(replaceExtension(input.name, '')).base
			});
			ctx.onProgress(1);
			return [{ path: replaceExtension(input.name, 'html'), type: 'text/html', blob: new Blob([html], { type: 'text/html' }) }];
		}
		case 'md-to-pdf': {
			const text = await textOf(input);
			const { markdownToPdf } = await import('./md-to-pdf.ts');
			const { documentTitle } = await import('./md-to-html.ts');
			const pdf = await markdownToPdf(text, {
				paper: str(o, 'paper', 'a4') === 'letter' ? 'letter' : 'a4',
				typeface: str(o, 'typeface', 'serif') === 'sans' ? 'sans' : 'serif',
				title: documentTitle(text) ?? splitName(replaceExtension(input.name, '')).base,
				signal: ctx.signal,
				onProgress: ctx.onProgress
			});
			ctx.onProgress(1);
			return [{ path: replaceExtension(input.name, 'pdf'), type: 'application/pdf', blob: new Blob([pdf as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }) }];
		}
		case 'pdf-to-png':
		case 'pdf-to-jpg': {
			const { pdfToImages } = await import('./pdf-to-image.ts');
			return pdfToImages(input.name, await bytesOf(input), {
				format: kind === 'pdf-to-png' ? 'png' : 'jpg',
				dpi: num(o, 'dpi', 150),
				pages: str(o, 'pages', ''),
				quality: num(o, 'quality', 85),
				signal: ctx.signal,
				onProgress: ctx.onProgress
			});
		}
	}
}

export function createDocsEngine(kind: DocsConversion): Engine {
	return {
		async convert(input, options, ctx) {
			return convert(kind, input, options, ctx);
		}
	};
}
