# Univerter website

The SvelteKit app behind [univerter.app](https://univerter.app): the batch converter, one page per category and one per
conversion pair, the privacy page and the Mac app's download page. It is a fully prerendered static site
(`adapter-static`); the converters run in the visitor's browser and nothing is uploaded. Build, test and layout
instructions are in the [main README](../../README.md).

```sh
npm run dev -w @univerter/web     # development server
npm run build -w @univerter/web   # static site in apps/web/build
```

## Search and discovery

Every page is plain prerendered HTML, so search engines and AI assistants can read it without running scripts.

- **Titles, descriptions and share cards:** `src/lib/shell/Seo.svelte` writes each page's title, meta description,
  canonical URL and OpenGraph/Twitter tags. The share image is the site's own (`static/icons/og.png`).
- **Short answer on each conversion page:** right under the heading, two to four sentences say what the pair does,
  what comes out and its real limits, and that nothing is uploaded (`src/lib/summary.ts`). Each sentence must stay
  true for the converter's options and the browser support matrix (`docs/browser-support.md`).
- **Structured data:** `src/lib/structured-data.ts` builds schema.org JSON-LD, rendered by `src/lib/shell/JsonLd.svelte`
  as `<script type="application/ld+json">` data blocks (browsers never run them, so the page CSP doesn't apply):
  - home: `Organization` (with the GitHub repository in `sameAs`), `WebSite` and `WebApplication`;
  - each conversion page: a `WebApplication` for the pair and the `BreadcrumbList` the page shows;
  - `/download/`: a `SoftwareApplication` for the Mac app.

  It describes only what the page shows. There are no ratings, reviews or hidden FAQ entries.
- **`/sitemap.xml`:** home, the category pages, every conversion page, `/privacy/` and `/download/`. `<lastmod>` is
  the date of the last commit that changed the website or its engines (set in `vite.config.ts`).
- **`/robots.txt`:** allows every crawler, search engines and AI crawlers included, and points to the sitemap.
- **`/llms.txt`:** a plain-text summary for AI assistants ([llmstxt.org](https://llmstxt.org)): what Univerter is,
  the category pages, one main page per converter, the Mac app and the source code.

The sitemap, robots.txt and llms.txt are generated from the converter registry, so adding a converter adds its page
everywhere. Pages that shouldn't be indexed (`/design/`) set `noindex` and stay out of the sitemap.
