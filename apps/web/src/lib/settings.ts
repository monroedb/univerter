/**
 * User settings in localStorage (`univerter:settings`). Only preferences live here:
 * default target per input format, a concurrency override, auto-download, and the last options per converter.
 * Never file names or file content. Every read is validated, so a corrupt or old value falls back to defaults.
 */
import { isFormatId, type FormatId, type OptionSchema, type OptionValue, type OptionValues } from '@univerter/core';

export const SETTINGS_KEY = 'univerter:settings';
const VERSION = 1;
const MAX_CONCURRENCY = 32;

export interface Settings {
	/** Converter id per input format, e.g. `{ pdf: 'pdf-to-md' }`. */
	defaultTargets: Partial<Record<FormatId, string>>;
	/** Files converted at once; null = automatic (cores − 1). */
	concurrency: number | null;
	/** Download each file as soon as it is done. */
	autoDownload: boolean;
	/** Last options used per converter id (validated against the schema again when used). */
	options: Record<string, OptionValues>;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
	defaultTargets: {},
	concurrency: null,
	autoDownload: false,
	options: {}
});

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function isOptionValue(v: unknown): v is OptionValue {
	return (
		typeof v === 'boolean' ||
		(typeof v === 'number' && Number.isFinite(v)) ||
		(typeof v === 'string' && v.length <= 500) ||
		(Array.isArray(v) && v.length <= 100 && v.every((x) => typeof x === 'string' && x.length <= 200))
	);
}

/** Coerce anything (parsed JSON, an old version) into valid settings. Never throws. */
export function parseSettings(raw: unknown): Settings {
	const s: Settings = { defaultTargets: {}, concurrency: null, autoDownload: false, options: {} };
	if (!isRecord(raw)) return s;
	if (isRecord(raw.defaultTargets)) {
		for (const [k, v] of Object.entries(raw.defaultTargets)) if (isFormatId(k) && typeof v === 'string' && ID.test(v)) s.defaultTargets[k] = v;
	}
	if (typeof raw.concurrency === 'number' && Number.isInteger(raw.concurrency) && raw.concurrency >= 1) {
		s.concurrency = Math.min(MAX_CONCURRENCY, raw.concurrency);
	}
	s.autoDownload = raw.autoDownload === true;
	if (isRecord(raw.options)) {
		for (const [id, values] of Object.entries(raw.options)) {
			if (!ID.test(id) || !isRecord(values)) continue;
			const clean: OptionValues = {};
			for (const [k, v] of Object.entries(values)) if (isOptionValue(v)) clean[k] = v;
			s.options[id] = clean;
		}
	}
	return s;
}

function storage(): Storage | undefined {
	try {
		return globalThis.localStorage;
	} catch {
		return undefined; // blocked (privacy mode, sandboxed frame)
	}
}

export function loadSettings(): Settings {
	try {
		const text = storage()?.getItem(SETTINGS_KEY);
		return parseSettings(text ? JSON.parse(text) : undefined);
	} catch {
		return parseSettings(undefined);
	}
}

const listeners = new Set<(s: Settings) => void>();

/** Merge a change into the stored settings and return the result. Storage failures are ignored. */
export function updateSettings(change: (s: Settings) => void): Settings {
	const next = loadSettings();
	change(next);
	const clean = parseSettings(next);
	try {
		storage()?.setItem(SETTINGS_KEY, JSON.stringify({ version: VERSION, ...clean }));
	} catch {
		/* quota or blocked: settings are a convenience */
	}
	for (const fn of listeners) fn(clean);
	return clean;
}

/**
 * Call `onchange` whenever the settings change: in this page (any `updateSettings`) or in another tab of the site
 * (a `storage` event). Returns the stop function.
 */
export function watchSettings(onchange: (s: Settings) => void): () => void {
	const onStorage = (e: StorageEvent) => {
		if (e.key === SETTINGS_KEY || e.key === null) onchange(loadSettings());
	};
	listeners.add(onchange);
	globalThis.addEventListener?.('storage', onStorage);
	return () => {
		listeners.delete(onchange);
		globalThis.removeEventListener?.('storage', onStorage);
	};
}

/**
 * Bring options saved under an older schema up to date before they are resolved (unknown or invalid values are
 * dropped by `resolveOptions` anyway; this keeps the ones that changed type but not meaning).
 * - `ocr` was a boolean and is now a select (docs/DECISIONS.md D15): `true` → "always" (the user had turned OCR on);
 *   `false` was simply the old default, so it is dropped and the new default ("ask") applies.
 */
export function upgradeOptions(schema: OptionSchema, saved: Readonly<Record<string, unknown>> | undefined): Record<string, unknown> | undefined {
	if (!saved) return saved;
	const ocr = schema.fields.find((f) => f.id === 'ocr');
	if (ocr?.kind !== 'select' || typeof saved.ocr !== 'boolean') return { ...saved };
	const { ocr: old, ...rest } = saved;
	return old && ocr.choices.some((c) => c.value === 'always') ? { ...rest, ocr: 'always' } : rest;
}
