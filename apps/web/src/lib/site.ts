/**
 * Site-wide constants for SEO (canonical URLs, sitemap, robots.txt, OpenGraph). SITE_URL is the production origin
 * without a trailing slash: the custom domain of the Cloudflare Pages project (univerter.pages.dev redirects here, see
 * docs/deploy.md). It is never fetched at runtime.
 */
export const SITE_URL = 'https://univerter.app';
export const SITE_NAME = 'Univerter';
/** The public source repository (MIT), linked from the header and footer. A plain link: never fetched by the app. */
export const REPO_URL = 'https://github.com/monroedb/univerter';

/**
 * Buy Me a Coffee page. The only place this address is written: the website's links use it, and the Mac app reads it
 * from here at build time (apps/desktop/src-tauri/build.rs). A plain link: no widget, script or image from that site.
 */
export const DONATE_URL = 'https://buymeacoffee.com/monroedb';

/** The Mac app's source folder in the repository. */
export const DESKTOP_SOURCE_URL = `${REPO_URL}/tree/main/apps/desktop`;
/**
 * The latest published Mac release's disk image. The release workflow uploads it under this version-free name next
 * to the versioned one, so /releases/latest/download/ always points at the newest published version.
 */
export const DESKTOP_DMG_URL = `${REPO_URL}/releases/latest/download/Univerter.dmg`;
/**
 * Whether a Mac release has been published. Until it is, the download button says "Coming soon". The site never
 * asks GitHub (no third-party requests), so this is flipped by hand once the first release is public.
 */
export const DESKTOP_AVAILABLE = false;

/** Absolute URL for a site path ("/convert/heic-to-jpg/" → "https://univerter.app/convert/heic-to-jpg/"). */
export const absolute = (path: string): string => `${SITE_URL}${path.startsWith('/') ? path : `/${path}`}`;
