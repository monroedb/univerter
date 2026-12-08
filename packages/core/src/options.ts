/**
 * Option schemas: each converter declares its options as data, and the UI renders the form from it.
 * Values are plain JSON so they can cross the worker boundary and be persisted as user defaults.
 */

export type OptionValue = string | number | boolean | string[];
export type OptionValues = Record<string, OptionValue>;

export interface OptionChoice {
	readonly value: string;
	readonly label: string;
	readonly hint?: string;
}

interface FieldBase {
	/** Key in the options object, e.g. "quality". Unique within a schema. */
	readonly id: string;
	readonly label: string;
	/** One short sentence shown under the control. */
	readonly help?: string;
	/** Hidden behind "More options" by default. */
	readonly advanced?: boolean;
	/** Only show (and only apply) this field when another field has one of these values. */
	readonly visibleWhen?: { readonly field: string; readonly equals: OptionValue | readonly OptionValue[] };
}

export interface SelectField extends FieldBase {
	readonly kind: 'select';
	readonly default: string;
	readonly choices: readonly OptionChoice[];
}

export interface MultiSelectField extends FieldBase {
	readonly kind: 'multiselect';
	readonly default: readonly string[];
	readonly choices: readonly OptionChoice[];
	readonly min?: number;
	readonly max?: number;
}

export interface NumberField extends FieldBase {
	readonly kind: 'number';
	readonly default: number;
	readonly min: number;
	readonly max: number;
	readonly step?: number;
	/** Shown after the value, e.g. "%", "kbps", "px". */
	readonly unit?: string;
	/** 'slider' for bounded "feel" values like quality; 'input' for exact numbers like width. */
	readonly control?: 'slider' | 'input';
	/** Allows an empty value meaning "keep original" (e.g. resize width). Stored as 0. */
	readonly optional?: boolean;
}

export interface BooleanField extends FieldBase {
	readonly kind: 'boolean';
	readonly default: boolean;
}

export interface TextField extends FieldBase {
	readonly kind: 'text';
	readonly default: string;
	readonly placeholder?: string;
	/** Regular expression source the value must match (anchored automatically). Empty string is always allowed. */
	readonly pattern?: string;
	readonly maxLength?: number;
}

export type OptionField = SelectField | MultiSelectField | NumberField | BooleanField | TextField;

export interface OptionSchema {
	readonly fields: readonly OptionField[];
}

export const NO_OPTIONS: OptionSchema = { fields: [] };

export interface OptionIssue {
	readonly field: string;
	readonly message: string;
}

export function defaultOptions(schema: OptionSchema): OptionValues {
	const out: OptionValues = {};
	for (const f of schema.fields) out[f.id] = Array.isArray(f.default) ? [...f.default] : (f.default as OptionValue);
	return out;
}

export function isFieldVisible(field: OptionField, values: OptionValues): boolean {
	if (!field.visibleWhen) return true;
	const actual = values[field.visibleWhen.field];
	const wanted = field.visibleWhen.equals;
	// An array lists acceptable values ("show when format is jpg or webp").
	const list: readonly OptionValue[] = Array.isArray(wanted) ? (wanted as readonly OptionValue[]) : [wanted as OptionValue];
	return list.some((w) => w === actual);
}

/**
 * Coerce untrusted input (persisted defaults, URL params, UI state) into valid values for a schema.
 * Unknown keys are dropped, missing or invalid values fall back to defaults, numbers are clamped and snapped to
 * `step`. Never throws: problems are returned as issues so the UI can show them.
 */
export function resolveOptions(schema: OptionSchema, input: Readonly<Record<string, unknown>> = {}): {
	values: OptionValues;
	issues: OptionIssue[];
} {
	const values = defaultOptions(schema);
	const issues: OptionIssue[] = [];
	for (const f of schema.fields) {
		if (!Object.hasOwn(input, f.id) || input[f.id] === undefined) continue;
		const raw = input[f.id];
		const bad = (message: string) => issues.push({ field: f.id, message });
		switch (f.kind) {
			case 'select': {
				if (typeof raw === 'string' && f.choices.some((c) => c.value === raw)) values[f.id] = raw;
				else bad(`"${String(raw)}" is not one of the choices`);
				break;
			}
			case 'multiselect': {
				if (Array.isArray(raw) && raw.every((v) => typeof v === 'string' && f.choices.some((c) => c.value === v))) {
					const unique = [...new Set(raw as string[])];
					if ((f.min !== undefined && unique.length < f.min) || (f.max !== undefined && unique.length > f.max)) {
						bad(`choose between ${f.min ?? 0} and ${f.max ?? f.choices.length}`);
					} else values[f.id] = unique;
				} else bad('contains values that are not choices');
				break;
			}
			case 'number': {
				const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
				if (f.optional && (raw === '' || raw === null || n === 0)) {
					values[f.id] = 0;
				} else if (Number.isFinite(n)) {
					let v = Math.min(f.max, Math.max(f.min, n));
					if (f.step) v = Math.min(f.max, Math.round((v - f.min) / f.step) * f.step + f.min);
					values[f.id] = Number(v.toFixed(10));
					if (v !== n) bad(`adjusted to ${values[f.id]}`);
				} else bad('is not a number');
				break;
			}
			case 'boolean': {
				if (typeof raw === 'boolean') values[f.id] = raw;
				else if (raw === 'true' || raw === 'false') values[f.id] = raw === 'true';
				else bad('is not true or false');
				break;
			}
			case 'text': {
				if (typeof raw !== 'string') {
					bad('is not text');
					break;
				}
				const v = f.maxLength ? raw.slice(0, f.maxLength) : raw;
				if (v !== '' && f.pattern && !new RegExp(`^(?:${f.pattern})$`).test(v)) bad('has an invalid format');
				else values[f.id] = v;
				break;
			}
		}
	}
	return { values, issues };
}

/** Checks a schema is well-formed (unique ids, defaults valid). Used by the registry at registration time. */
export function validateSchema(schema: OptionSchema): string[] {
	const problems: string[] = [];
	const ids = new Set<string>();
	for (const f of schema.fields) {
		if (ids.has(f.id)) problems.push(`duplicate option id "${f.id}"`);
		ids.add(f.id);
		if ((f.kind === 'select' || f.kind === 'multiselect') && f.choices.length === 0) problems.push(`"${f.id}" has no choices`);
		if (f.kind === 'select' && !f.choices.some((c) => c.value === f.default)) problems.push(`"${f.id}" default is not a choice`);
		if (f.kind === 'number' && (f.default < f.min || f.default > f.max) && !(f.optional && f.default === 0))
			problems.push(`"${f.id}" default is out of range`);
		if (f.visibleWhen && !schema.fields.some((o) => o.id === f.visibleWhen!.field))
			problems.push(`"${f.id}" depends on unknown field "${f.visibleWhen.field}"`);
	}
	return problems;
}

/** Page range syntax shared by PDF converters: "1-3, 5, 8-" (1-based, open-ended allowed). */
export const PAGE_RANGE_PATTERN = '\\s*\\d+\\s*(-\\s*\\d*\\s*)?(,\\s*\\d+\\s*(-\\s*\\d*\\s*)?)*';

/** Expand a page range string into sorted 1-based page numbers within [1, pageCount]. Empty means all pages. */
export function parsePageRange(range: string, pageCount: number): number[] {
	if (!range.trim()) return Array.from({ length: pageCount }, (_, i) => i + 1);
	const pages = new Set<number>();
	for (const part of range.split(',')) {
		const m = /^\s*(\d+)\s*(?:-\s*(\d*)\s*)?$/.exec(part);
		if (!m) continue;
		const start = Number(m[1]);
		const end = m[2] === undefined ? start : m[2] === '' ? pageCount : Number(m[2]);
		for (let p = Math.max(1, start); p <= Math.min(pageCount, end); p++) pages.add(p);
	}
	return [...pages].sort((a, b) => a - b);
}
