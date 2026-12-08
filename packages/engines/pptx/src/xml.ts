/**
 * A small, order-preserving XML tree over fast-xml-parser (workers have no DOMParser). Element order matters in
 * PresentationML (runs, paragraphs, shapes), so the parser runs with `preserveOrder` and its output is turned into
 * plain nodes: `{ n: 'a:p', a: { lvl: '1' }, c: [...] }`, text nodes `{ n: '#text', t: '…' }`.
 */
import { XMLParser } from 'fast-xml-parser';

export interface XNode {
	/** Qualified name ("a:p"), or "#text". */
	readonly n: string;
	readonly a: Readonly<Record<string, string>>;
	readonly c: readonly XNode[];
	/** Text of a "#text" node. */
	readonly t?: string;
}

const parser = new XMLParser({
	preserveOrder: true,
	ignoreAttributes: false,
	attributeNamePrefix: '',
	trimValues: false,
	parseTagValue: false,
	parseAttributeValue: false,
	processEntities: true,
	htmlEntities: true,
	ignoreDeclaration: true,
	ignorePiTags: true
});

const NO_ATTRS: Readonly<Record<string, string>> = Object.freeze({});

type Raw = Record<string, unknown>;

function convert(list: unknown): XNode[] {
	const out: XNode[] = [];
	if (!Array.isArray(list)) return out;
	for (const raw of list as Raw[]) {
		for (const key of Object.keys(raw)) {
			if (key === ':@') continue;
			if (key === '#text') {
				out.push({ n: '#text', a: NO_ATTRS, c: [], t: String(raw[key] ?? '') });
				continue;
			}
			const attrs = (raw[':@'] as Record<string, unknown> | undefined) ?? undefined;
			const a: Record<string, string> = {};
			if (attrs) for (const [k, v] of Object.entries(attrs)) a[k] = String(v);
			out.push({ n: key, a: attrs ? a : NO_ATTRS, c: convert(raw[key]) });
		}
	}
	return out;
}

/** Parse an XML document; returns its root element (or null for an empty / unreadable document). */
export function parseXml(text: string): XNode | null {
	let raw: unknown;
	try {
		raw = parser.parse(text);
	} catch {
		return null;
	}
	return convert(raw).find((x) => x.n !== '#text') ?? null;
}

/** Local name without the prefix: "a:p" → "p". */
export const local = (n: string) => n.slice(n.indexOf(':') + 1);

/** First child element with this qualified name. */
export function child(x: XNode | null | undefined, name: string): XNode | undefined {
	if (!x) return undefined;
	for (const c of x.c) if (c.n === name) return c;
	return undefined;
}

/** All child elements with this qualified name. */
export function children(x: XNode | null | undefined, name: string): XNode[] {
	return x ? x.c.filter((c) => c.n === name) : [];
}

/** Follow a path of child names: `path(sp, 'p:nvSpPr', 'p:nvPr', 'p:ph')`. */
export function path(x: XNode | null | undefined, ...names: string[]): XNode | undefined {
	let cur = x ?? undefined;
	for (const n of names) {
		cur = child(cur, n);
		if (!cur) return undefined;
	}
	return cur;
}

/** Depth-first search for descendants with this name (not descending into a match). */
export function findAll(x: XNode | null | undefined, name: string, out: XNode[] = []): XNode[] {
	if (!x) return out;
	for (const c of x.c) {
		if (c.n === name) out.push(c);
		else findAll(c, name, out);
	}
	return out;
}

/** First descendant with this name. */
export function find(x: XNode | null | undefined, name: string): XNode | undefined {
	if (!x) return undefined;
	for (const c of x.c) {
		if (c.n === name) return c;
		const d = find(c, name);
		if (d) return d;
	}
	return undefined;
}

/** Concatenated text of all "#text" descendants. */
export function textOf(x: XNode | null | undefined): string {
	if (!x) return '';
	if (x.n === '#text') return x.t ?? '';
	let s = '';
	for (const c of x.c) s += textOf(c);
	return s;
}

/** An attribute as a number, or `d`. */
export function num(x: XNode | null | undefined, attr: string, d: number): number {
	const v = x?.a[attr];
	if (v === undefined || v === '') return d;
	const n = Number(v);
	return Number.isFinite(n) ? n : d;
}

/** An OOXML boolean attribute ("1", "true", "on"), or undefined when absent. */
export function bool(x: XNode | null | undefined, attr: string): boolean | undefined {
	const v = x?.a[attr];
	if (v === undefined) return undefined;
	return v === '1' || v === 'true' || v === 'on';
}

/**
 * Markup compatibility (`mc:AlternateContent`): the first `mc:Choice` whose namespaces we understand, else
 * `mc:Fallback`. We understand the PowerPoint 2010 extensions used for equations (a14) and p14 media.
 */
export function alternate(x: XNode, understood: (requires: string) => boolean): XNode | undefined {
	for (const c of x.c) if (c.n === 'mc:Choice' && understood(c.a.Requires ?? '')) return c;
	return child(x, 'mc:Fallback');
}
