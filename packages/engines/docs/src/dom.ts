/// <reference path="./vendor.d.ts" />
/**
 * Worker-safe HTML parsing for untrusted input.
 *
 * Engines run in a Web Worker, where there is no `DOMParser`. We parse with domino (BSD-2-Clause, the HTML5
 * spec-compliant parser turndown itself uses under Node): it builds a plain object tree and **never runs scripts,
 * loads images, stylesheets, frames or fonts, or touches the network**. After parsing we remove active and
 * invisible content and every attribute that isn't needed for Markdown, so anything turndown keeps as raw HTML
 * (complex tables) is inert too.
 */
import domino from '@mixmark-io/domino';

/** Elements dropped with their content: scripts, styles, embedded documents, form controls, metadata. */
const DROP = [
	'script', 'style', 'noscript', 'template', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'link', 'meta',
	'base', 'title', 'head', 'canvas', 'audio', 'video', 'source', 'track', 'map', 'button', 'select', 'textarea', 'dialog',
	'math'
].join(',');

/** Attributes kept (per element) because Markdown needs them; everything else (on*, style, data-*) is removed. */
const KEEP_ATTRS: Record<string, readonly string[]> = {
	a: ['href', 'title'],
	img: ['src', 'alt', 'title'],
	td: ['colspan', 'rowspan', 'align'],
	th: ['colspan', 'rowspan', 'align'],
	col: ['align'],
	ol: ['start'],
	input: ['type', 'checked'],
	code: ['class'],
	pre: ['class', 'lang'],
	div: ['class'],
	span: []
};

const UNSAFE_URL = /^\s*(?:javascript|vbscript|file|data(?!:image\/(?:png|jpe?g|gif|webp|avif);))/i;

export function parseHtmlDocument(html: string): Document {
	return domino.createDocument(html, true);
}

/** Remove active/invisible content and non-essential attributes, in place. */
// Note: no DOM globals (Element, NodeList iteration) here: in a worker they don't exist, and domino's NodeLists
// are array-likes, so everything goes through Array.from.
export function sanitizeTree(root: Element | Document): void {
	const all = (sel: string) => Array.from(root.querySelectorAll(sel));
	for (const el of all(DROP)) el.remove();
	for (const el of all('[hidden],[aria-hidden="true"]')) el.remove();
	for (const el of all('input')) if (el.getAttribute('type') !== 'checkbox') el.remove();
	const elements = root.nodeType === 1 ? [root as Element, ...all('*')] : all('*');
	for (const el of elements) {
		const keep = KEEP_ATTRS[el.localName] ?? [];
		for (const attr of Array.from(el.attributes)) {
			if (!keep.includes(attr.name)) el.removeAttribute(attr.name);
		}
		for (const name of ['href', 'src'] as const) {
			const v = el.getAttribute(name);
			if (v !== null && UNSAFE_URL.test(v)) el.removeAttribute(name);
		}
	}
}

/**
 * The part of a page worth converting: the single `<main>` (or single `<article>`) if there is one, else `<body>`.
 */
export function contentRoot(doc: Document): Element {
	const mains = doc.querySelectorAll('main');
	if (mains.length === 1) return mains[0]!;
	const articles = doc.querySelectorAll('article');
	if (articles.length === 1) return articles[0]!;
	return doc.body ?? doc.documentElement;
}

/** Decode HTML bytes: BOM, then `<meta charset>` in the first 2 KB, else UTF-8. */
export function decodeHtml(bytes: Uint8Array): string {
	if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder('utf-8').decode(bytes);
	if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
	if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
	const head = new TextDecoder('latin1').decode(bytes.subarray(0, 2048));
	const m = /<meta[^>]+charset\s*=\s*["']?\s*([\w-]+)/i.exec(head);
	const label = m?.[1]?.toLowerCase();
	if (label && label !== 'utf-8' && label !== 'utf8') {
		try {
			return new TextDecoder(label).decode(bytes);
		} catch {
			/* unknown label: fall through to UTF-8 */
		}
	}
	return new TextDecoder('utf-8').decode(bytes);
}
