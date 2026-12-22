/**
 * Recently used converters (route slugs) for the command palette, in localStorage (`univerter:recent`).
 * Only converter slugs are stored, never file names or contents. Every read is validated.
 */
export const RECENT_KEY = 'univerter:recent';
const MAX = 6;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function loadRecent(): string[] {
	try {
		const raw = JSON.parse(globalThis.localStorage?.getItem(RECENT_KEY) ?? '[]');
		return Array.isArray(raw) ? raw.filter((s): s is string => typeof s === 'string' && SLUG.test(s)).slice(0, MAX) : [];
	} catch {
		return [];
	}
}

/** Move these slugs to the front (most recent first). Storage failures are ignored. */
export function pushRecent(...slugs: string[]): void {
	const fresh = slugs.filter((s) => SLUG.test(s));
	if (!fresh.length) return;
	const next = [...new Set([...fresh, ...loadRecent()])].slice(0, MAX);
	try {
		globalThis.localStorage?.setItem(RECENT_KEY, JSON.stringify(next));
	} catch {
		/* blocked or full: recents are a convenience */
	}
}

/** Forget every recent converter. */
export function clearRecent(): void {
	try {
		globalThis.localStorage?.removeItem(RECENT_KEY);
	} catch {
		/* blocked: nothing was stored */
	}
}
