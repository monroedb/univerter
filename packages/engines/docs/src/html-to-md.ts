/** HTML → Markdown (untrusted input: parsed inertly, sanitised, never executed or fetched). */
import { ConversionError } from '@univerter/core';
import { contentRoot, decodeHtml, parseHtmlDocument, sanitizeTree } from './dom.ts';
import { createTurndown, toMarkdown, type Flavor } from './to-markdown.ts';

export function htmlToMarkdown(html: string, flavor: Flavor): string {
	const doc = parseHtmlDocument(html);
	const root = contentRoot(doc);
	sanitizeTree(root);
	return toMarkdown(createTurndown(flavor), root);
}

export async function convertHtmlToMarkdown(bytes: Uint8Array, flavor: Flavor): Promise<string> {
	const html = decodeHtml(bytes);
	if (!html.trim()) throw new ConversionError('empty-input');
	const md = htmlToMarkdown(html, flavor);
	if (!md.trim()) throw new ConversionError('empty-input', 'This page has no readable text to convert.');
	return md;
}
