/**
 * Parsers and writers for JSON, YAML and XML, with readable errors that carry the line number.
 *
 * XML mapping (documented in README.md, round-trips XML → JSON/YAML → XML):
 * - an element becomes a key; repeated sibling elements become an array;
 * - attributes become keys prefixed with "@" (`<a id="1">` → `{ "a": { "@id": 1 } }`);
 * - text next to attributes or child elements goes in "#text"; an element with only text becomes that value;
 * - text and attribute values are typed losslessly (see `typeScalar`); CDATA is merged into text; comments,
 *   processing instructions and the XML declaration are dropped.
 */
import { ConversionError } from '@univerter/core';
import { XMLBuilder, XMLParser, XMLValidator } from 'fast-xml-parser';
import { parseAllDocuments, stringify as yamlStringify } from 'yaml';
import { isPlainObject, typeScalar } from './values.ts';

export const ATTR_PREFIX = '@';
export const TEXT_KEY = '#text';

// ---------------------------------------------------------------------------------------------------------------
// Errors

/** 1-based line and column of a character offset. */
export function lineColumn(text: string, offset: number): { line: number; column: number } {
	let line = 1;
	let last = -1;
	for (let i = 0; i < offset && i < text.length; i++) {
		if (text.charCodeAt(i) === 10) {
			line++;
			last = i;
		}
	}
	return { line, column: offset - last };
}

function syntaxError(kind: string, line: number | undefined, column: number | undefined, reason: string): ConversionError {
	const where = line ? ` on line ${line}` : '';
	return new ConversionError('corrupt-input', `This ${kind} file has a syntax error${where}.`, {
		detail: `${line ? `Line ${line}${column ? `, column ${column}` : ''}: ` : ''}${reason}`
	});
}

// ---------------------------------------------------------------------------------------------------------------
// JSON

export function parseJson(text: string): unknown {
	const body = text.replace(/^﻿/, '');
	if (!body.trim()) throw new ConversionError('empty-input');
	try {
		return JSON.parse(body);
	} catch (e) {
		const msg = e instanceof Error ? e.message : String(e);
		// V8: "... (line 3 column 5)" or "... at position 42"; SpiderMonkey: "at line 3 column 5"; JSC: none.
		const lc = /line (\d+) column (\d+)/i.exec(msg);
		if (lc) throw syntaxError('JSON', Number(lc[1]), Number(lc[2]), msg);
		const pos = /position (\d+)/i.exec(msg);
		if (pos) {
			const { line, column } = lineColumn(body, Number(pos[1]));
			throw syntaxError('JSON', line, column, msg);
		}
		if (/end of (JSON )?(data|input)/i.test(msg)) {
			throw syntaxError('JSON', lineColumn(body, body.length).line, undefined, msg);
		}
		throw syntaxError('JSON', undefined, undefined, msg);
	}
}

export type JsonIndent = '0' | '2' | '4' | 'tab';

export function indentUnit(indent: string): string {
	return indent === 'tab' ? '\t' : indent === '4' ? '    ' : indent === '0' ? '' : '  ';
}

export function writeJson(value: unknown, indent: string): string {
	return JSON.stringify(value, null, indentUnit(indent)) + '\n';
}

// ---------------------------------------------------------------------------------------------------------------
// YAML

export function parseYaml(text: string): unknown {
	if (!text.trim()) throw new ConversionError('empty-input');
	const docs = parseAllDocuments(text, { prettyErrors: true, uniqueKeys: false, merge: true });
	const list = Array.isArray(docs) ? docs : [];
	for (const d of list) {
		const err = d.errors[0];
		if (err) {
			const pos = err.linePos?.[0];
			throw syntaxError('YAML', pos?.line, pos?.col, (err.message.split('\n')[0] ?? err.message).replace(/ at line \d+, column \d+:?$/, ''));
		}
	}
	const values = list.map((d) => d.toJS({ maxAliasCount: 1000 }) as unknown);
	if (values.length === 0) throw new ConversionError('empty-input');
	return values.length === 1 ? values[0] : values;
}

export function writeYaml(value: unknown): string {
	// YAML 1.1-safe quoting ("2024-04-02", "yes", "0x1F" stay strings for PyYAML and other 1.1 readers too).
	return yamlStringify(value, { lineWidth: 0, aliasDuplicateObjects: false, version: '1.1' });
}

// ---------------------------------------------------------------------------------------------------------------
// XML

function typeXmlTree(v: unknown): unknown {
	if (typeof v === 'string') return typeScalar(v);
	if (Array.isArray(v)) return v.map(typeXmlTree);
	if (isPlainObject(v)) {
		// Attributes first, then text, then child elements: reads like the XML.
		const out: Record<string, unknown> = {};
		const keys = Object.keys(v);
		const rank = (k: string) => (k.startsWith(ATTR_PREFIX) ? 0 : k === TEXT_KEY ? 1 : 2);
		for (const k of keys.sort((a, b) => rank(a) - rank(b))) out[k] = typeXmlTree(v[k]);
		return out;
	}
	return v;
}

export function parseXml(text: string): unknown {
	const body = text.replace(/^﻿/, '');
	if (!body.trim()) throw new ConversionError('empty-input');
	const valid = XMLValidator.validate(body, { allowBooleanAttributes: true });
	if (valid !== true) {
		throw syntaxError('XML', valid.err.line, valid.err.col, valid.err.msg);
	}
	const parser = new XMLParser({
		ignoreAttributes: false,
		attributeNamePrefix: ATTR_PREFIX,
		textNodeName: TEXT_KEY,
		allowBooleanAttributes: true,
		parseTagValue: false,
		parseAttributeValue: false,
		trimValues: true,
		ignoreDeclaration: true,
		ignorePiTags: true,
		// Internal DTD entities are expanded with hard limits (no "billion laughs"); external entities never load.
		processEntities: { enabled: true, maxTotalExpansions: 10_000, maxExpandedLength: 1_000_000 },
		maxNestedTags: 1000
	});
	try {
		return typeXmlTree(parser.parse(body));
	} catch (e) {
		throw syntaxError('XML', undefined, undefined, e instanceof Error ? e.message : String(e));
	}
}

/** Make a key a valid XML element/attribute name: "first name" → "first_name", "1x" → "_1x". */
export function xmlName(key: string): string {
	let s = key.replace(/[^\w.-]/g, '_');
	if (!/^[A-Za-z_]/.test(s)) s = `_${s}`;
	if (/^xml/i.test(s)) s = `_${s}`;
	return s;
}

/** Normalise data for the XML builder: valid names, nested arrays wrapped, null → empty element. */
function xmlNode(v: unknown, item: string): unknown {
	if (v === null || v === undefined) return '';
	// A list inside a list has no element name of its own: its entries become <value> elements.
	if (Array.isArray(v)) return v.map((x) => (Array.isArray(x) ? { value: xmlNode(x, item) } : xmlNode(x, item)));
	if (v instanceof Date) return v.toISOString();
	if (isPlainObject(v)) {
		const out: Record<string, unknown> = {};
		for (const [k, val] of Object.entries(v)) {
			if (k === TEXT_KEY) out[k] = val === null || val === undefined ? '' : String(val);
			else if (k.startsWith(ATTR_PREFIX) && k.length > 1 && (val === null || typeof val !== 'object')) {
				out[ATTR_PREFIX + xmlName(k.slice(1))] = val ?? '';
			} else out[xmlName(k)] = xmlNode(val, item);
		}
		return out;
	}
	return v;
}

export interface XmlNames {
	readonly root: string;
	readonly item: string;
}

/** Build the top-level object for the XML builder: `{ root: ... }`. */
export function xmlDocumentObject(value: unknown, names: XmlNames): Record<string, unknown> {
	const root = xmlName(names.root || 'root');
	const item = xmlName(names.item || 'item');
	// A document that already has a single root element (e.g. it came from XML) keeps it.
	if (isPlainObject(value)) {
		const keys = Object.keys(value);
		if (keys.length === 1 && !keys[0]!.startsWith(ATTR_PREFIX) && keys[0] !== TEXT_KEY && isPlainObject(value[keys[0]!])) {
			return { [xmlName(keys[0]!)]: xmlNode(value[keys[0]!], item) };
		}
		return { [root]: xmlNode(value, item) };
	}
	if (Array.isArray(value)) return { [root]: { [item]: xmlNode(value, item) } };
	return { [root]: xmlNode(value, item) };
}

export function xmlBuilder(): XMLBuilder {
	return new XMLBuilder({
		ignoreAttributes: false,
		attributeNamePrefix: ATTR_PREFIX,
		textNodeName: TEXT_KEY,
		format: true,
		indentBy: '  ',
		suppressEmptyNode: true,
		suppressBooleanAttributes: false,
		processEntities: true
	});
}

/**
 * A batch of records as `<item>` elements, indented as children of the root (used when streaming rows). Built as
 * `<root>…</root>` and unwrapped, so multi-line text is never re-indented.
 */
export function xmlItems(builder: XMLBuilder, rows: readonly unknown[], item: string): string {
	if (rows.length === 0) return '';
	const nodes = rows.map((row) => (Array.isArray(row) ? { value: xmlNode(row, item) } : xmlNode(row, item)));
	const xml = builder.build({ r: { [xmlName(item || 'item')]: nodes } }) as string;
	return xml.slice(xml.indexOf('\n') + 1, xml.lastIndexOf('</r>'));
}

export function writeXml(value: unknown, names: XmlNames): string {
	return `<?xml version="1.0" encoding="UTF-8"?>\n${xmlBuilder().build(xmlDocumentObject(value, names))}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Fast YAML for flat rows (CSV → YAML): ~5× faster than the generic writer on millions of rows.

const YAML_PLAIN = /^[\p{L}_][\p{L}\p{N}\p{M} _.\/()-]*$/u;
const YAML_RESERVED = /^(?:true|false|yes|no|on|off|y|n|null|~)$/i;

function yamlScalar(v: unknown): string {
	if (v === null || v === undefined) return 'null';
	if (typeof v === 'number') return Number.isFinite(v) ? String(v) : v > 0 ? '.inf' : v < 0 ? '-.inf' : '.nan';
	if (typeof v === 'boolean') return v ? 'true' : 'false';
	const s = String(v);
	if (s === '') return '""';
	if (YAML_PLAIN.test(s) && !s.endsWith(' ') && !YAML_RESERVED.test(s) && !/ (#|-)|: /.test(s)) return s;
	// JSON string syntax is valid YAML double-quoted syntax.
	return JSON.stringify(s);
}

/** One flat record (scalars only) or array of scalars as a YAML sequence item. */
export function yamlRow(row: Record<string, unknown> | unknown[]): string {
	if (Array.isArray(row)) {
		if (row.length === 0) return '- []\n';
		return `- - ${row.map(yamlScalar).join('\n  - ')}\n`;
	}
	const keys = Object.keys(row);
	if (keys.length === 0) return '- {}\n';
	let s = '';
	keys.forEach((k, i) => {
		const v = row[k];
		const value = Array.isArray(v) ? `[${v.map(yamlScalar).join(', ')}]` : yamlScalar(v);
		s += `${i === 0 ? '- ' : '  '}${yamlScalar(k)}: ${value}\n`;
	});
	return s;
}
