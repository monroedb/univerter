// The Mac app's Settings window (apps/desktop/src-tauri/src/settings.rs). Built into the app only: on the website the
// route isn't prerendered and shows "not found".
import { error } from '@sveltejs/kit';

export const prerender = __UNIVERTER_DESKTOP__;

export const load = () => {
	if (!__UNIVERTER_DESKTOP__) error(404, 'Not found');
};
