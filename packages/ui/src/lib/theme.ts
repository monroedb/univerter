export type ThemePreference = 'system' | 'light' | 'dark';
export const THEME_STORAGE_KEY = 'univerter:theme';

/** Reads the saved override ("system" when none, or when storage is blocked). Browser only. */
export function getThemePreference(): ThemePreference {
	try {
		const t = localStorage.getItem(THEME_STORAGE_KEY);
		if (t === 'light' || t === 'dark') return t;
	} catch {
		/* storage blocked */
	}
	return 'system';
}

/** Applies and persists a theme. "system" removes both the attribute and the stored key. Browser only. */
export function setThemePreference(pref: ThemePreference, persist = true): void {
	const root = document.documentElement;
	if (pref === 'system') delete root.dataset.theme;
	else root.dataset.theme = pref;
	if (!persist) return;
	try {
		if (pref === 'system') localStorage.removeItem(THEME_STORAGE_KEY);
		else localStorage.setItem(THEME_STORAGE_KEY, pref);
	} catch {
		/* storage blocked: the attribute still applies for this page view */
	}
	window.dispatchEvent(new CustomEvent<ThemePreference>(THEME_CHANGE_EVENT, { detail: pref }));
}

/** Fired on `window` when this page changes the theme (a person picked one). Not fired for `persist = false`. */
export const THEME_CHANGE_EVENT = 'univerter:theme-change';
/** Fired on `window` (by the Mac app) when another window changed the stored theme. */
export const THEME_SYNC_EVENT = 'univerter:theme-sync';

/**
 * Follow theme changes made elsewhere: another browser tab (a `storage` event) or another window of the Mac app
 * (THEME_SYNC_EVENT). Applies the stored theme to this page and calls `onchange` with it. Returns the stop function.
 */
export function watchThemePreference(onchange: (pref: ThemePreference) => void): () => void {
	const sync = () => {
		const pref = getThemePreference();
		setThemePreference(pref, false);
		onchange(pref);
	};
	const onStorage = (e: StorageEvent) => {
		if (e.key === THEME_STORAGE_KEY || e.key === null) sync();
	};
	window.addEventListener('storage', onStorage);
	window.addEventListener(THEME_SYNC_EVENT, sync);
	return () => {
		window.removeEventListener('storage', onStorage);
		window.removeEventListener(THEME_SYNC_EVENT, sync);
	};
}
