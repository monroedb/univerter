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
}
