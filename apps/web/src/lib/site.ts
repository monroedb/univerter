/**
 * Site-wide constants for SEO (canonical URLs, sitemap, robots.txt, OpenGraph). SITE_URL is the production origin
 * without a trailing slash: the custom domain of the Cloudflare Pages project (univerter.pages.dev redirects here, see
 * docs/deploy.md). It is never fetched at runtime.
 */
export const SITE_URL = 'https://univerter.app';
export const SITE_NAME = 'Univerter';
/** The public source repository (MIT), linked from the footer. A plain link: never fetched by the app. */
export const REPO_URL = 'https://github.com/monroedb/univerter';

/** Absolute URL for a site path ("/convert/heic-to-jpg/" → "https://univerter.app/convert/heic-to-jpg/"). */
export const absolute = (path: string): string => `${SITE_URL}${path.startsWith('/') ? path : `/${path}`}`;
