// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	/** True only in the desktop app's build (vite.config.ts, docs/desktop.md). */
	const __UNIVERTER_DESKTOP__: boolean;
	/** Date of the last commit that changed the website or its engines, YYYY-MM-DD (vite.config.ts; the sitemap's lastmod). */
	const __SITE_UPDATED__: string;

	namespace App {
		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
