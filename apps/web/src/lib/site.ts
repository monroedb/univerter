/**
 * Site-wide constants for SEO (canonical URLs, sitemap, robots.txt, OpenGraph). SITE_URL is the production origin
 * without a trailing slash. Cloudflare Pages address for now (no custom domain); it is never fetched at runtime.
 */
export const SITE_URL = 'https://univerter.pages.dev';
export const SITE_NAME = 'Univerter';
/** The public source repository (MIT), linked from the footer. A plain link: never fetched by the app. */
export const REPO_URL = 'https://github.com/monroedb/univerter';

/** Absolute URL for a site path ("/convert/heic-to-jpg/" → "https://univerter.pages.dev/convert/heic-to-jpg/"). */
export const absolute = (path: string): string => `${SITE_URL}${path.startsWith('/') ? path : `/${path}`}`;
