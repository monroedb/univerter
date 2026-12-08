/**
 * Desktop app only: calls into the Mac app (apps/desktop/src-tauri, `#[tauri::command]`s) and keeping the app's
 * appearance in step with the page's theme. Only reached behind `__UNIVERTER_DESKTOP__`, so the website doesn't
 * include it.
 */
import { getThemePreference, THEME_CHANGE_EVENT, type ThemePreference } from '@univerter/ui';

type Invoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
const tauri = () => (globalThis as { __TAURI_INTERNALS__?: { invoke: Invoke } }).__TAURI_INTERNALS__;

export function appInvoke<T = void>(cmd: string, args?: Record<string, unknown>): Promise<T> {
	const t = tauri();
	return t ? t.invoke<T>(cmd, args) : Promise.reject(new Error('not in the Mac app'));
}

/**
 * Tell the app the page's theme now, and again whenever a person changes it here: the app (title bars, alerts) follows
 * it, and its other windows apply the stored value. Returns the stop function.
 */
export function followThemeInApp(): () => void {
	const tell = (theme: ThemePreference) => void appInvoke('set_app_theme', { theme }).catch(() => {});
	tell(getThemePreference());
	const onChange = (e: Event) => tell((e as CustomEvent<ThemePreference>).detail);
	window.addEventListener(THEME_CHANGE_EVENT, onChange);
	return () => window.removeEventListener(THEME_CHANGE_EVENT, onChange);
}
