/**
 * DOCX → Markdown: mammoth (Word → semantic HTML: headings from styles, lists, tables, links, bold/italic,
 * footnotes) → the same sanitise + turndown pipeline as HTML → Markdown.
 *
 * Images: with "Include images" each embedded picture is written once as `images/image-N.<ext>` (an extra output)
 * and referenced relatively; without it, pictures are left out (their alt text is kept in italics).
 */
import { ConversionError } from '@univerter/core';
import mammoth from 'mammoth';
import { parseHtmlDocument, sanitizeTree } from './dom.ts';
import { createTurndown, toMarkdown, type Flavor } from './to-markdown.ts';

export interface ExtractedImage {
	readonly path: string;
	readonly type: string;
	readonly bytes: Uint8Array;
}

const EXT: Record<string, string> = {
	'image/png': 'png',
	'image/jpeg': 'jpg',
	'image/gif': 'gif',
	'image/bmp': 'bmp',
	'image/tiff': 'tiff',
	'image/webp': 'webp',
	'image/svg+xml': 'svg',
	'image/x-emf': 'emf',
	'image/x-wmf': 'wmf'
};

export interface DocxResult {
	readonly markdown: string;
	readonly images: ExtractedImage[];
}

export async function docxToMarkdown(
	bytes: Uint8Array,
	opts: { flavor: Flavor; images: boolean; signal?: AbortSignal }
): Promise<DocxResult> {
	if (bytes.byteLength === 0) throw new ConversionError('empty-input');
	if (!(bytes[0] === 0x50 && bytes[1] === 0x4b)) {
		// Encrypted .docx files are OLE compound files (D0 CF 11 E0), not ZIPs.
		if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
			throw new ConversionError('password-protected', 'This Word document is password-protected or is an old .doc file.');
		}
		throw new ConversionError('unsupported-input', 'This is not a Word .docx file.');
	}
	const images: ExtractedImage[] = [];
	const seen = new Map<string, string>();
	let html: string;
	try {
		const arrayBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
		// The browser build of mammoth reads `arrayBuffer`; its Node build (unit tests) reads `buffer`.
		const NodeBuffer = (globalThis as { Buffer?: { from(b: ArrayBuffer): unknown } }).Buffer;
		const input = NodeBuffer ? { arrayBuffer, buffer: NodeBuffer.from(arrayBuffer) } : { arrayBuffer };
		const result = await mammoth.convertToHtml(
			input as { arrayBuffer: ArrayBuffer },
			{
				externalFileAccess: false,
				convertImage: mammoth.images.imgElement(async (image) => {
					if (!opts.images) return { src: '' };
					const data = new Uint8Array(await image.readAsArrayBuffer());
					const key = `${data.byteLength}:${data.subarray(0, 64).join(',')}:${data.subarray(-64).join(',')}`;
					const known = seen.get(key);
					if (known) return { src: known };
					const ext = EXT[image.contentType] ?? 'bin';
					const path = `images/image-${images.length + 1}.${ext}`;
					images.push({ path, type: image.contentType || 'application/octet-stream', bytes: data });
					seen.set(key, path);
					return { src: path };
				})
			}
		);
		html = result.value;
	} catch (e) {
		const msg = e instanceof Error ? e.message : String(e);
		throw new ConversionError('corrupt-input', 'This Word document looks damaged or incomplete.', { detail: msg });
	}
	if (opts.signal?.aborted) throw new ConversionError('cancelled');
	const doc = parseHtmlDocument(`<!doctype html><html><body>${html}</body></html>`);
	const body = doc.body;
	sanitizeTree(body);
	tidyTables(body);
	const markdown = toMarkdown(createTurndown(opts.flavor), body);
	return { markdown, images };
}

/**
 * Word tables rarely mark a header row, but their first row nearly always is one. Without a header, a GFM table
 * would get an empty header row; so the first row becomes `<th>` cells when it has no merged cells. Bold that
 * wraps a whole header cell is dropped (headers are bold anyway), and a cell's single `<p>` is unwrapped.
 */
function tidyTables(root: Element): void {
	for (const table of Array.from(root.querySelectorAll('table'))) {
		const doc = table.ownerDocument;
		for (const cell of Array.from(table.querySelectorAll('td, th'))) {
			const only = cell.children.length === 1 ? cell.children[0]! : null;
			if (only?.localName === 'p' && cell.textContent?.trim() === only.textContent?.trim()) {
				while (only.firstChild) cell.insertBefore(only.firstChild, only);
				only.remove();
			}
		}
		if (table.querySelector('thead, th')) continue;
		const first = table.querySelector('tr');
		if (!first || first.querySelector('[colspan],[rowspan]')) continue;
		for (const td of Array.from(first.children)) {
			if (td.localName !== 'td') continue;
			const th = doc.createElement('th');
			while (td.firstChild) th.appendChild(td.firstChild);
			td.replaceWith(th);
			for (const strong of Array.from(th.querySelectorAll('strong, b'))) {
				if (strong.textContent?.trim() === th.textContent?.trim()) {
					while (strong.firstChild) strong.parentNode!.insertBefore(strong.firstChild, strong);
					strong.remove();
				}
			}
		}
	}
}
