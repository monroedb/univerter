/**
 * Shared value helpers: lossless typing of text cells, and turning arbitrary data into a table (for CSV output).
 */

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

/**
 * Type a text value (CSV cell, XML text/attribute) **only when it is lossless**:
 * - "42", "-3.5", "0.25" become numbers; "true"/"false" become booleans;
 * - anything whose number form would print differently stays a string: leading-zero IDs ("00123"), "+1", "1.50",
 *   "1e3", "-0", integers beyond 2^53, phone numbers, ZIP codes. So JSON → CSV gives back exactly what was in the CSV.
 * - empty stays "" (a CSV cell is never "missing").
 */
export function typeScalar(s: string): string | number | boolean {
	if (s === 'true') return true;
	if (s === 'false') return false;
	if (s.length > 0 && s.length < 32 && NUMBER.test(s)) {
		const n = Number(s);
		if (Number.isFinite(n) && String(n) === s && (Number.isSafeInteger(n) || !Number.isInteger(n))) return n;
	}
	return s;
}

export function isPlainObject(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Cell text for CSV output: scalars as-is, null/undefined empty, nested data as compact JSON. */
export function cellText(v: unknown): string {
	if (v === null || v === undefined) return '';
	if (typeof v === 'string') return v;
	if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') return String(v);
	if (v instanceof Date) return v.toISOString();
	return JSON.stringify(v);
}

/**
 * Find the list of records inside a parsed document, so `{ "root": { "item": [...] } }` (typical XML) or
 * `{ "data": [...] }` (typical API JSON) becomes a table of the items rather than one wide row.
 * Rules: descend through objects with exactly one key; otherwise, if exactly one property is a non-empty array, use it.
 */
export function findRecords(value: unknown): unknown {
	let v = value;
	for (let depth = 0; depth < 32; depth++) {
		if (!isPlainObject(v)) return v;
		const keys = Object.keys(v);
		if (keys.length === 1 && typeof v[keys[0]!] === 'object' && v[keys[0]!] !== null) {
			v = v[keys[0]!];
			continue;
		}
		const obj = v;
		const arrays = keys.filter((k) => Array.isArray(obj[k]) && (obj[k] as unknown[]).length > 0);
		if (arrays.length === 1) return obj[arrays[0]!];
		return v;
	}
	return v;
}

/**
 * Flatten nested objects into dot paths: { a: { b: 1 } } → { "a.b": 1 }. Arrays are kept as values. XML text
 * nodes collapse into their element's column (`title.#text` → `title`) and attributes read `title.@edition`.
 */
export function flatten(obj: Record<string, unknown>, prefix = '', out: Record<string, unknown> = {}): Record<string, unknown> {
	for (const [k, v] of Object.entries(obj)) {
		const key = prefix ? (k === '#text' ? prefix : `${prefix}.${k}`) : k;
		if (isPlainObject(v) && Object.keys(v).length > 0) flatten(v, key, out);
		else out[key] = v;
	}
	return out;
}

export interface Table {
	/** Column names, or null when the rows are plain arrays (no header row). */
	readonly header: string[] | null;
	readonly rows: unknown[][];
}

/** Turn any parsed document into rows and columns. */
export function toTable(value: unknown): Table {
	const v = findRecords(value);
	if (!Array.isArray(v)) {
		if (isPlainObject(v)) return objectsTable([v]);
		return { header: null, rows: [[v]] };
	}
	if (v.length === 0) return { header: null, rows: [] };
	if (v.every((r) => Array.isArray(r))) return { header: null, rows: v as unknown[][] };
	if (v.some((r) => isPlainObject(r))) return objectsTable(v.map((r) => (isPlainObject(r) ? r : { value: r })));
	return { header: null, rows: v.map((r) => [r]) };
}

function objectsTable(records: Record<string, unknown>[]): Table {
	const columns = new Map<string, number>();
	const flat = records.map((r) => flatten(r));
	for (const r of flat) for (const k of Object.keys(r)) if (!columns.has(k)) columns.set(k, columns.size);
	const header = [...columns.keys()];
	return { header, rows: flat.map((r) => header.map((h) => r[h])) };
}
