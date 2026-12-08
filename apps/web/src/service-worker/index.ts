/**
 * Offline support (works offline after first load). Registered by the shell in production only.
 *
 * - Install: precache the app shell, i.e. the core pages ("/", categories, privacy, the SPA fallback page and one
 *   tool page), every script and stylesheet those pages load, the small static files and the fonts. Engine code
 *   (/engines/**, engine chunks, workers, WASM) is NOT precached: it is large and most people use one or two.
 * - Runtime: /_app/immutable/** and /engines/** are cache-first in a versioned cache, so an engine used once online
 *   keeps working offline. Pages are network-first and cached as they are visited.
 * - Offline navigation: the cached page, else the client-rendered shell (/app-shell/), which renders any route.
 * Only this site's own files are ever cached. User files never pass through here (they are local Blobs).
 */
import { assets, immutable } from '$app/manifest';
import { version } from '$app/env';
import { self as sw } from '$app/service-worker';

const SHELL = `univerter-shell-${version}`;
const RUNTIME = `univerter-runtime-${version}`;
const PAGES = `univerter-pages-${version}`;
const OURS = /^univerter-/;

const FALLBACK = '/app-shell/';
const CORE_PAGES = ['/', '/documents/', '/images/', '/audio/', '/video/', '/data/', '/privacy/', FALLBACK, '/convert/png-to-jpg/'];
/** Static files worth having offline: everything in static/ except engine assets and the deploy config. */
const abs = (p: string) => (p.startsWith('/') ? p : `/${p}`);
const STATIC = assets.map((a) => abs(a.path)).filter((p) => !p.startsWith('/engines/') && p !== '/_headers');
/** The app's own fonts, latin subsets only (other subsets load on demand and are runtime-cached). */
const FONTS = immutable.map((a) => abs(a.path)).filter((p) => /\/(?:bricolage-grotesque|ibm-plex-mono)-latin-(?:wght|\d{3})-normal\.[\w-]+\.woff2$/.test(p));

const isRuntimeCached = (path: string) => path.startsWith('/_app/immutable/') || path.startsWith('/engines/');

/**
 * Worker entry scripts (/_app/immutable/workers/*.js: the engine worker and two tiny AVIF helpers, ~15 KB gzipped).
 * Every converter starts in the engine worker, so without it offline a never-used converter fails with "stopped
 * unexpectedly" (the worker can't even start) instead of core's "couldn't be loaded … connect once" from the engine
 * import. Their engine chunks (/workers/chunks/, /workers/assets/) stay lazy and are runtime-cached on first use.
 */
const WORKER_ENTRIES = immutable.map((a) => abs(a.path)).filter((p) => /^\/_app\/immutable\/workers\/[^/]+\.js$/.test(p));

/**
 * Every app stylesheet (~13 KB gzipped in all). Hydration preloads CSS that no page's HTML names (e.g. the error
 * node's, via the entry's preload map); fetched on the first visit before this worker controls the page, it was never
 * cached, and offline WebKit then failed to hydrate any page ("Unable to preload CSS"). Found by the offline e2e test.
 */
const STYLES = immutable.map((a) => abs(a.path)).filter((p) => /^\/_app\/immutable\/assets\/[^/]+\.css$/.test(p));

/** Route components and entry points: small, and needed to render any page client-side (e.g. offline). */
const ENTRIES = immutable.map((a) => abs(a.path)).filter((p) => /^\/_app\/immutable\/(?:entry|nodes)\/[^/]+\.js$/.test(p));

/** Script and stylesheet URLs a prerendered page references (modulepreloads, CSS, the start script's imports). */
function pageAssets(html: string, base: string): string[] {
	return [...html.matchAll(/["']([^"']*_app\/immutable\/[^"'?#]+\.(?:js|css))["']/g)].map((m) => new URL(m[1]!, base).pathname);
}

/** Static imports of a JS chunk (`import … from "./x.js"`, `import "./x.js"`); dynamic `import()` is not followed. */
function staticImports(code: string, base: string): string[] {
	return [...code.matchAll(/(?:\bfrom|\bimport)\s*["']([^"']+\.js)["']/g)].map((m) => new URL(m[1]!, base).pathname);
}

async function precache(): Promise<void> {
	const cache = await caches.open(SHELL);
	const origin = sw.location.origin;
	const scripts = new Set<string>(ENTRIES);
	const others = new Set<string>([...STATIC, ...FONTS, ...STYLES, ...WORKER_ENTRIES]);
	await Promise.all(
		CORE_PAGES.map(async (path) => {
			const res = await fetch(path, { cache: 'reload' });
			if (!res.ok) return; // e.g. a tool page renamed: not fatal
			const html = await res.text();
			for (const url of pageAssets(html, origin + path)) (url.endsWith('.css') ? others : scripts).add(url);
			await cache.put(path, new Response(html, { status: 200, headers: res.headers }));
		})
	);
	// Follow static imports so every module the shell needs is cached, not only the top-level ones.
	const queue = [...scripts];
	const seen = new Set<string>();
	while (queue.length) {
		const batch = queue.splice(0).filter((u) => !seen.has(u) && !u.includes('/workers/'));
		await Promise.all(
			batch.map(async (url) => {
				seen.add(url);
				const res = await fetch(url);
				if (!res.ok) return;
				for (const dep of staticImports(await res.clone().text(), origin + url)) if (!seen.has(dep)) queue.push(dep);
				await cache.put(url, res);
			})
		);
	}
	await cache.addAll([...others]);
}

sw.addEventListener('install', (event: ExtendableEvent) => {
	event.waitUntil(precache().then(() => sw.skipWaiting()));
});

sw.addEventListener('activate', (event: ExtendableEvent) => {
	event.waitUntil(
		(async () => {
			for (const key of await caches.keys()) if (OURS.test(key) && ![SHELL, RUNTIME, PAGES].includes(key)) await caches.delete(key);
			await sw.clients.claim();
		})()
	);
});

/** A cached response that is safe to hand to a navigation (no "redirected" flag). */
function clean(res: Response): Response {
	return res.redirected ? new Response(res.body, { status: res.status, statusText: res.statusText, headers: res.headers }) : res;
}

async function cacheFirst(request: Request, cacheName: string): Promise<Response> {
	const hit = await caches.match(request, { ignoreSearch: true, ignoreVary: true });
	if (hit) return hit;
	const res = await fetch(request);
	// Only whole, successful, same-origin responses (never a partial range or an error).
	if (res.ok && res.status === 200 && res.type === 'basic') {
		const copy = res.clone();
		void caches.open(cacheName).then((c) => c.put(request, copy));
	}
	return res;
}

async function navigate(request: Request, path: string): Promise<Response> {
	try {
		const res = await fetch(request);
		if (res.ok && res.type === 'basic') {
			const copy = res.clone();
			void caches.open(PAGES).then((c) => c.put(path, copy));
		}
		return res;
	} catch (err) {
		const withSlash = path.endsWith('/') ? path : `${path}/`;
		for (const key of [path, withSlash, FALLBACK]) {
			const hit = await caches.match(key, { ignoreSearch: true, ignoreVary: true });
			if (hit) return clean(hit);
		}
		throw err;
	}
}

sw.addEventListener('fetch', (event: FetchEvent) => {
	const { request } = event;
	if (request.method !== 'GET' || request.headers.has('range')) return;
	const url = new URL(request.url);
	if (url.origin !== sw.location.origin || url.pathname === '/service-worker.js') return;

	if (request.mode === 'navigate') {
		event.respondWith(navigate(request, url.pathname));
	} else if (isRuntimeCached(url.pathname)) {
		event.respondWith(cacheFirst(request, RUNTIME));
	} else {
		// Small static files (icons, manifest, theme script): cache first if precached, else the network.
		event.respondWith(caches.match(request, { ignoreSearch: true, ignoreVary: true }).then((hit) => hit ?? fetch(request)));
	}
});
