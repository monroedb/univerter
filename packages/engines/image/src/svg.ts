/**
 * SVG → PNG, on the main thread (workers can't rasterise SVG: createImageBitmap rejects SVG blobs there).
 *
 * The SVG is untrusted. It is never inserted into the page's DOM: we parse it with DOMParser (which never runs
 * scripts), strip scripts, event handlers and every external reference, set the output size on the root element,
 * and draw it through an <img> loaded from a Blob URL. SVG in an <img> runs in the browser's "secure static mode":
 * no script execution and no network fetches, so this is defence in depth.
 */
import { ConversionError, replaceExtension, type ConvertContext, type InputFile, type OptionValues, type OutputFile } from '@univerter/core';
import { toConversionError } from './errors.ts';
import { MAX_PIXELS, MAX_SIDE, svgOutputSize, type Size } from './size.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';
const URL_ATTRS = new Set(['href', 'xlink:href', 'src', 'data', 'action', 'formaction', 'background', 'poster', 'srcset', 'codebase', 'cite']);
// foreignObject (embedded HTML) is dropped too: Chrome taints any canvas an SVG with foreignObject is drawn on, so
// the PNG could never be exported.
const DROP_ELEMENTS = new Set(['foreignobject', 'script', 'iframe', 'embed', 'object', 'audio', 'video', 'link', 'meta', 'base', 'frame', 'frameset', 'applet']);

/** Local references (#id) and inline data: URIs are kept; anything that would reach a network or file is dropped. */
const isSafeRef = (v: string) => {
	const s = v.trim().toLowerCase();
	return s === '' || s.startsWith('#') || s.startsWith('data:');
};

/** Remove url(...) pointing elsewhere and @import rules from CSS text. */
export function scrubCss(css: string): string {
	return css
		.replace(/@import\s+[^;]+;?/gi, '')
		.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi, (m, _q, u: string) => (isSafeRef(u) ? m : 'none'));
}

const UNITS: Record<string, number> = { '': 1, px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, q: 96 / 101.6, em: 16, ex: 8, rem: 16 };

/** "12.5mm" → px. Undefined for percentages, "auto" and junk. */
export function parseLength(v: string | null | undefined): number | undefined {
	if (!v) return undefined;
	const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*([a-z]*)\s*$/i.exec(v);
	if (!m) return undefined;
	const k = UNITS[m[2]!.toLowerCase()];
	const n = Number(m[1]) * (k ?? NaN);
	return Number.isFinite(n) && n > 0 ? n : undefined;
}

/** Intrinsic size per the SVG sizing rules: width/height, else the viewBox, else the 300×150 default. */
export function intrinsicSize(width: number | undefined, height: number | undefined, viewBox: readonly number[] | undefined): Size {
	const vb = viewBox && viewBox.length === 4 && viewBox[2]! > 0 && viewBox[3]! > 0 ? { w: viewBox[2]!, h: viewBox[3]! } : undefined;
	if (width && height) return { width, height };
	if (vb) {
		if (width) return { width, height: (width * vb.h) / vb.w };
		if (height) return { width: (height * vb.w) / vb.h, height };
		return { width: vb.w, height: vb.h };
	}
	return { width: width ?? 300, height: height ?? 150 };
}

export interface PreparedSvg {
	readonly markup: string;
	readonly intrinsic: Size;
	readonly output: Size;
}

/** Parse, sanitise and size an SVG. DOM-only (DOMParser/XMLSerializer); throws readable ConversionErrors. */
export function prepareSvg(text: string, scale: number, width: number): PreparedSvg {
	const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
	const err = doc.getElementsByTagName('parsererror')[0];
	if (err) {
		const detail = (err.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
		const line = /line\s+(\d+)/i.exec(detail)?.[1];
		throw new ConversionError('corrupt-input', `This SVG has a syntax error${line ? ` on line ${line}` : ''} and can't be drawn.`, { detail });
	}
	const root = doc.documentElement;
	if (root.localName !== 'svg' || root.namespaceURI !== SVG_NS) {
		throw new ConversionError('corrupt-input', "This file isn't an SVG image (its root element isn't <svg> in the SVG namespace).");
	}
	// Sanitise.
	for (const el of Array.from(doc.getElementsByTagName('*'))) {
		if (DROP_ELEMENTS.has(el.localName.toLowerCase())) {
			el.remove();
			continue;
		}
		for (const a of Array.from(el.attributes)) {
			const n = a.name.toLowerCase();
			if (n.startsWith('on')) el.removeAttribute(a.name);
			else if (URL_ATTRS.has(n) || n.endsWith(':href')) {
				if (!isSafeRef(a.value)) el.removeAttribute(a.name);
			} else if (n === 'style' || /url\(/i.test(a.value)) el.setAttribute(a.name, scrubCss(a.value));
		}
		if (el.localName === 'style' && el.textContent) el.textContent = scrubCss(el.textContent);
	}
	// Size.
	const vb = (root.getAttribute('viewBox') ?? '')
		.trim()
		.split(/[\s,]+/)
		.map(Number)
		.filter((n) => Number.isFinite(n));
	const intrinsic = intrinsicSize(parseLength(root.getAttribute('width')), parseLength(root.getAttribute('height')), vb.length === 4 ? vb : undefined);
	const output = svgOutputSize(intrinsic, scale, width);
	if (output.width > MAX_SIDE || output.height > MAX_SIDE || output.width * output.height > MAX_PIXELS) {
		throw new ConversionError('invalid-options', `That size (${output.width} × ${output.height} px) is too large for a PNG made in the browser. Use a smaller scale or width.`);
	}
	if (vb.length !== 4) root.setAttribute('viewBox', `0 0 ${intrinsic.width} ${intrinsic.height}`);
	root.setAttribute('width', String(output.width));
	root.setAttribute('height', String(output.height));
	return { markup: new XMLSerializer().serializeToString(doc), intrinsic, output };
}

export async function convertSvg(input: InputFile, options: OptionValues, ctx: ConvertContext): Promise<OutputFile[]> {
	if (typeof document === 'undefined' || typeof Image === 'undefined') {
		throw new ConversionError('unsupported-browser', 'SVG conversion needs to run on the page, not in a worker.');
	}
	if (input.size === 0) throw new ConversionError('empty-input');
	ctx.onProgress(0, 'Reading');
	const text = await input.blob.text();
	if (!text.trim()) throw new ConversionError('empty-input');
	ctx.onProgress(0.1, 'decode');
	const scale = typeof options.scale === 'number' ? options.scale : 2;
	const width = typeof options.maxWidth === 'number' ? options.maxWidth : 0;
	const prepared = prepareSvg(text, scale, width);
	ctx.throwIfAborted();

	const url = URL.createObjectURL(new Blob([prepared.markup], { type: 'image/svg+xml' }));
	try {
		const img = new Image(prepared.output.width, prepared.output.height);
		img.decoding = 'async';
		img.src = url;
		try {
			await img.decode();
		} catch (e) {
			throw new ConversionError('corrupt-input', "This SVG couldn't be drawn. It may use features browsers don't support in images.", {
				detail: String((e as Error)?.message ?? e)
			});
		}
		ctx.throwIfAborted();
		ctx.onProgress(0.5, 'encode');
		const { width: w, height: h } = prepared.output;
		const canvas = new OffscreenCanvas(w, h);
		const c = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D | null;
		if (!c) throw new ConversionError('out-of-memory', undefined, { detail: `Couldn't create a ${w}×${h} canvas` });
		if (options.background === 'white') {
			c.fillStyle = '#ffffff';
			c.fillRect(0, 0, w, h);
		}
		c.drawImage(img, 0, 0, w, h);
		let blob: Blob;
		try {
			blob = await canvas.convertToBlob({ type: 'image/png' });
		} catch (e) {
			if ((e as Error)?.name === 'SecurityError') {
				throw new ConversionError('unsupported-input', "This SVG uses content the browser won't let us export as an image.", { detail: String((e as Error).message) });
			}
			throw e;
		}
		canvas.width = canvas.height = 0;
		ctx.onProgress(1, 'encode');
		return [{ path: replaceExtension(input.name, 'png'), type: 'image/png', blob, primary: true }];
	} catch (e) {
		throw toConversionError(e, 'internal');
	} finally {
		URL.revokeObjectURL(url);
	}
}
