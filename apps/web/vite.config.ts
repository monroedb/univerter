import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// Cross-origin isolation (docs/DECISIONS.md D5). Everything is same-origin, so require-corp costs nothing and
// enables SharedArrayBuffer for multithreaded WASM. Production gets the same headers from static/_headers.
const isolationHeaders = {
	'Cross-Origin-Opener-Policy': 'same-origin',
	'Cross-Origin-Embedder-Policy': 'require-corp',
	'Cross-Origin-Resource-Policy': 'same-origin'
};

// Desktop app build (docs/desktop.md): `UNIVERTER_TARGET=desktop` (npm run build:desktop) builds the same UI into
// build-desktop/ for the Tauri app. It only adds Tauri's IPC endpoints to the page CSP and compiles in a few
// `__UNIVERTER_DESKTOP__` branches; in the website build that constant is false and those branches are removed.
const desktop = process.env.UNIVERTER_TARGET === 'desktop';

// The sitemap's <lastmod>: the date of the last commit that changed the website or its engines (YYYY-MM-DD), or
// today's date when git isn't available.
function siteUpdated(): string {
	try {
		const date = execFileSync('git', ['log', '-1', '--format=%cs', '--', '.', '../../packages'], { cwd: fileURLToPath(new URL('.', import.meta.url)), encoding: 'utf8' }).trim();
		if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
	} catch {
		// no git: fall through
	}
	return new Date().toISOString().slice(0, 10);
}

export default defineConfig({
	define: { __UNIVERTER_DESKTOP__: JSON.stringify(desktop), __SITE_UPDATED__: JSON.stringify(siteUpdated()) },
	plugins: [
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			// Fully prerendered static site: one HTML file per route (docs/DECISIONS.md D2). 404.html is the not-found page
			// for static hosts and the service worker's offline fallback: it boots the client router for any route.
			adapter: adapter({ pages: desktop ? 'build-desktop' : 'build', assets: desktop ? 'build-desktop' : 'build', fallback: '404.html', strict: true }),
			// The shell registers src/service-worker/ itself, in production builds only.
			serviceWorker: { register: false },
			// Absolute asset URLs: 404.html is served at arbitrary paths (static hosts, the offline fallback), where
			// document-relative "./_app/…" URLs would break.
			paths: { relative: false },
			// Page CSP. Prerendered pages get it as a <meta http-equiv> tag with hashes for SvelteKit's inline
			// bootstrap. Directives a meta tag can't carry (frame-ancestors) and the policy for worker scripts
			// come from static/_headers. No third-party origin appears anywhere: files never leave the device.
			csp: {
				mode: 'hash',
				directives: {
					'default-src': ['self'],
					'script-src': ['self', 'wasm-unsafe-eval'],
					'worker-src': ['self', 'blob:'],
					'connect-src': ['self', ...(desktop ? (['ipc:', 'http://ipc.localhost'] as const) : [])],
					'img-src': ['self', 'blob:', 'data:'],
					'media-src': ['self', 'blob:'],
					'font-src': ['self'],
					'style-src': ['self', 'unsafe-inline'],
					'object-src': ['none'],
					'base-uri': ['self'],
					'form-action': ['none'],
					'manifest-src': ['self']
				}
			}
		})
	],
	// End-to-end runs (UNIVERTER_E2E=1, set by playwright.config.ts) turn HMR off: other agents editing engine code that
	// workers import would otherwise make Vite reload the page mid-test and lose the queue. Modules are still
	// invalidated on change, so a fresh page load always gets current code.
	server: { headers: isolationHeaders, ...(process.env.UNIVERTER_E2E ? { hmr: false } : {}) },
	preview: { headers: isolationHeaders },
	// Module workers so engines can be code-split and lazy-loaded inside workers.
	worker: { format: 'es' },
	// WASM codecs locate their .wasm via import.meta.url; Vite's dev pre-bundling would break that (A4).
	optimizeDeps: { exclude: ['@jsquash/avif', '@jsquash/jpeg', '@jsquash/png', '@jsquash/webp', 'libheif-js'] },
	build: { target: 'es2022' }
});
