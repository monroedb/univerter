# Deploying Univerter

Univerter is a fully static site (SvelteKit `adapter-static`, every page prerendered). It is deployed to Cloudflare
Pages. Any static host works if it can set response headers per path, because the app needs cross-origin isolation and
a strict CSP (docs/DECISIONS.md D5).

## Before the first deploy

1. **Production URL** in `apps/web/src/lib/site.ts` (`SITE_URL`): set it to your Cloudflare Pages subdomain
   (`https://<project>.pages.dev`) or your custom domain. It is used for canonical links, the sitemap, robots.txt and
   OpenGraph tags (the e2e tests read it from there).
2. Decide whether the deploy should be indexed by search engines (see "Release checklist", step 4).

## Build

```sh
npm ci                 # always npm ci: exact versions from package-lock.json, never `npm install` on a build machine
npm run build          # runs apps/web/scripts/copy-engine-assets.mjs, then vite build
```

Output: `apps/web/build/` (pages, `_app/` bundles, `engines/` WASM and models, `service-worker.js`, `_headers`).
Node ≥ 22.18. The build itself needs no network beyond `npm ci`.

## Cloudflare Pages

- Dashboard: Workers & Pages → Create → **Pages** → Connect to Git → your repository. Production branch `main`,
  framework preset **None**, build command `npm ci && npm run build`, build output directory `apps/web/build`, root
  directory empty. Node comes from `.node-version` (26) at the repo root; a `NODE_VERSION=26` environment variable
  also works.
- `wrangler.toml` at the repo root (`pages_build_output_dir`) is read by Pages as the project's configuration.
- Cloudflare Pages applies `apps/web/build/_headers` (copied from `apps/web/static/_headers`) automatically.
- **Do not enable Cloudflare Web Analytics** (or any feature that injects scripts): it adds a third-party beacon, which
  the CSP blocks and the privacy promise rules out.
- Or from a machine: `npm ci && npm run build && npx wrangler pages deploy` (reads `wrangler.toml` at the repo root).
- **Custom domain:** the project's Custom domains tab → Set up a custom domain. With the domain's DNS on the same
  Cloudflare account, this adds the `CNAME @ → <project>.pages.dev` record and the certificate by itself. Then point
  `SITE_URL` at it (above). Two settings of the domain's zone (not the Pages project) must change, or the custom
  domain behaves differently from `<project>.pages.dev`:
  - Speed → Real user monitoring → **Disable completely**. Otherwise Cloudflare injects its analytics beacon
    (`static.cloudflareinsights.com`) into every page: the CSP blocks it, but it is a third-party script and the
    live check fails on it.
  - Caching → Configuration → Browser Cache TTL → **Respect Existing Headers**. Otherwise the zone's default (4 hours)
    turns `/service-worker.js`'s `Cache-Control: no-cache` into `max-age=14400`.
- **Redirect `<project>.pages.dev` to the custom domain:** account → Bulk Redirects. A redirect list with one entry
  (source `<project>.pages.dev`, target `https://<custom domain>`, 301, preserve query string, subpath matching,
  preserve path suffix; *not* "include subdomains", so preview deploys at `<hash>.<project>.pages.dev` keep working),
  and a bulk redirect rule that uses the list. `_redirects` can't do this: it can't match on the hostname. Visitors with
  the old address's service worker are redirected too, because page loads go to the network first; only offline use
  keeps the old address's cached copy.
- **Redirect `www.<custom domain>` to the custom domain:** DNS → a proxied `CNAME www → <custom domain>` record, then
  Rules → Redirect Rules → a Single Redirect: request URL `*://www.<custom domain>/*` (wildcard pattern), target
  `https://<custom domain>/${2}`, 301, preserve query string. `${2}` is the path; `${1}` would be the scheme. Both
  `http://` and `https://` requests are redirected, with the path and query kept.

## Other static hosts

Serve `apps/web/build/` and apply the rules in `apps/web/static/_headers`. The host must:

- send `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` on every response
  (SharedArrayBuffer for multithreaded WASM);
- send the strict CSP from `_headers` on `/_app/*`, `/engines/*` and `/service-worker.js` (a worker's CSP comes from its
  own script response);
- serve `.mjs` as JavaScript and `.wasm` as `application/wasm`;
- serve `404.html` with status 404 for unknown paths (it boots the client router; the service worker also uses it as
  the offline fallback);
- never cache `/service-worker.js` (`Cache-Control: no-cache`, set in `_headers`), so new deploys are picked up.

`node apps/web/scripts/serve-build.mjs [dir] --port 4400` is a reference implementation of all of this (no
dependencies; used for previews, Lighthouse and the production-build e2e projects).

## Release checklist

Run before a production deploy (or before sharing a test deploy's link):

1. **Install from the lockfile:** `npm ci`.
2. **Tests:** `npm test` (unit tests of every workspace plus the scorer self-tests), `npm run check` (type checks),
   and `cd apps/web && npx playwright test` (e2e in Chrome, Firefox and WebKit).
3. **Dependency check:** `node scripts/check-deps.mjs` (docs/DECISIONS.md, "Supply chain"). It reads
   `package-lock.json`, asks the npm registry about each installed version and fails when a package was published less
   than 14 days ago (`--days` changes the window; it prints the newest old-enough release to pin via root `overrides`),
   is deprecated or unpublished, or is flagged by `npm audit`. Fix or pin anything it lists before deploying.
4. **Indexing (`noindex`):** `apps/web/static/_headers` currently sends a temporary `X-Robots-Tag: noindex` on every
   response, so test deploys stay out of search engines. For a production deploy, delete that line (and the comment
   about it above the `/*` rule); as long as it is there, the site is never indexed. Keep it for preview or test
   deploys.

## After deploying

```sh
URL=https://your-domain
curl -sI $URL/ | grep -i -E 'cross-origin|content-security|x-robots-tag'
curl -sI $URL/engines/pdfjs/pdf.worker.min.mjs | grep -i -E 'content-type|content-security'   # text/javascript
curl -s -o /dev/null -w '%{http_code}\n' $URL/does-not-exist                                    # 404
```

Then `node apps/web/scripts/live-check.mjs $URL` (Chrome via Playwright): `crossOriginIsolated`, the service worker, one
conversion per category plus OCR, every request same-origin and GET-only, then the same conversions offline. Exit code 0
means all passed.
