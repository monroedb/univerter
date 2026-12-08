/**
 * Dev/preview only (the production site is static; there static/_headers sets these). SvelteKit page responses
 * don't get Vite's `server.headers`, so pages need the isolation headers added here to be crossOriginIsolated in
 * development and in Playwright runs, the same as in production.
 */
import type { Handle } from '@sveltejs/kit/hooks';

const PAGE_HEADERS: Record<string, string> = {
	'Cross-Origin-Opener-Policy': 'same-origin',
	'Cross-Origin-Embedder-Policy': 'require-corp',
	'Cross-Origin-Resource-Policy': 'same-origin',
	'Referrer-Policy': 'no-referrer',
	'X-Content-Type-Options': 'nosniff'
};

export const handle: Handle = async ({ event, resolve }) => {
	const response = await resolve(event);
	for (const [name, value] of Object.entries(PAGE_HEADERS)) response.headers.set(name, value);
	return response;
};
