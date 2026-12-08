# Univerter

A free, fast file converter that runs entirely in your browser. Files are never uploaded: every conversion happens on
your device, in Web Workers, with WebAssembly and the browser's own codecs. No accounts, no limits beyond your device,
and it keeps working offline after the first visit.

**Use it at [univerter.app](https://univerter.app).**

Drop 50 files, convert them all, and get them back in one zip. Batch conversion and batch download are first-class.

The flagship converter is **PDF → Markdown**: headings, lists, tables, superscripts and equations, optional OCR for
slides that are pictures of text, and optional image export. It was tuned on a private set of lecture decks, with
CloudConvert's output as the public benchmark to match or beat. Those private test files are gitignored, and the tests
that use them skip when they are absent.

## What it converts

More than 70 conversions, each with its own page at `/convert/<from>-to-<to>/`:

| Category | Conversions |
|---|---|
| Images | PNG, JPG, WebP, AVIF, BMP, HEIC → each other (where it makes sense); GIF → PNG; SVG → PNG |
| Audio | MP3, WAV, FLAC, OGG, M4A (AAC) → each other |
| Video | MP4, MOV, WebM → MP4 / WebM / GIF / MP3 |
| Documents | PDF → Markdown, text, PNG, JPG; PowerPoint (.pptx) → Markdown, text; DOCX → Markdown; HTML → Markdown; Markdown → HTML, PDF |
| Data | CSV, JSON, YAML, XML → each other; XLSX → CSV, JSON |

Browser support per converter (Chrome, Firefox, Safari/WebKit): [docs/browser-support.md](docs/browser-support.md).
When a browser can't do a conversion, the app says so up front instead of failing silently.

## Privacy

- Nothing about your files (bytes, names, metadata) leaves the browser. The Content Security Policy only allows
  connections to the site itself (`connect-src 'self'`), and every script, font, WASM module and OCR model is served
  from the same origin.
- No analytics, no third-party scripts, no cookies. Settings are stored locally in the browser.
- The end-to-end tests fail if any test makes a request to another origin or any non-GET request.

## Development

Requires Node ≥ 22.18 (developed on Node 26) and npm.

```sh
npm ci                      # exact versions from package-lock.json (never `npm install` to set up)
npm run dev                 # dev server (copies engine assets to apps/web/static/engines/ first)
npm run build               # production build → apps/web/build/
node apps/web/scripts/serve-build.mjs   # serve the build like the production host (applies _headers), port 4400
```

### Layout

```
apps/web/                 SvelteKit app (static, prerendered): routes, batch queue, service worker, e2e tests
packages/core/            contracts (ConverterSpec, Engine), registry, worker pool, queue, naming, errors
packages/ui/              design system (tokens, components), shown at /design
packages/engines/pdf-md/  PDF → Markdown / text (pdf.js, optional tesseract.js OCR)
packages/engines/pptx/    PowerPoint (.pptx) → Markdown / text (reads the slide XML; OCR shared with pdf-md)
packages/engines/image/   images (browser codecs first, jSquash / libheif WASM fallbacks)
packages/engines/av/      audio and video (WebCodecs + Mediabunny; LAME, FFmpeg AAC, libFLAC encoders)
packages/engines/docs/    DOCX / HTML / Markdown / PDF documents
packages/engines/data/    CSV / JSON / YAML / XML / XLSX
scripts/                  PDF → Markdown scorer and runner, PPTX runner, dependency check
fixtures/                 public test files per category (fixtures/<category>/public/)
docs/                     decisions (DECISIONS.md), engine notes, design system, deployment
```

Every converter is a `ConverterSpec` registered in the app's registry; its engine is loaded lazily inside a worker
from the pool, so the app shell stays small (about 106–129 KB gzipped). Design decisions and their reasons are in
[docs/DECISIONS.md](docs/DECISIONS.md).

### Tests

```sh
npm test -w @univerter/core                 # unit tests per workspace (also -w @univerter/engine-image, …)
node --test scripts/                        # scorer self-tests
npm run check -w @univerter/web             # type check (svelte-check)
cd apps/web && npx playwright test          # e2e: every converter in Chrome, Firefox and WebKit, batch, offline,
                                            # mobile, no-network (about 4–5 minutes, builds the app first)
UNIVERTER_LIGHTHOUSE=1 npx playwright test --project=prod-chrome budget   # Lighthouse + app shell budget
UNIVERTER_LARGE=1 npx playwright test --project=prod-chrome memory.large  # large files (needs ffmpeg locally)
node scripts/run-pdf-md.ts [--ocr always]   # run PDF → Markdown over fixtures/pdf and score the output
node scripts/run-pptx.ts <file.pptx>        # run PowerPoint → Markdown on one file
```

Firefox and WebKit for Playwright: `npx playwright install firefox webkit`.

**Your own test files.** Drop them in `fixtures/<category>/local/` (for example `fixtures/images/local/` for HEIC
photos, `fixtures/pdf/local/` for PDFs, `fixtures/pptx/local/` for decks). That folder is gitignored, and the
local-corpus tests (for example `packages/engines/pdf-md/src/local-corpus.node.test.ts` and
`apps/web/tests/local-corpus.prod.spec.ts`) pick its files up when present and skip when it is empty. To score your
own PDFs against a reference conversion, put `<name>.cloudconvert.md` next to `<name>.pdf` in `fixtures/pdf/local/`
and score the engine's output with `node scripts/score-md.ts --candidates <output dir> --refs fixtures/pdf/local`
(CloudConvert output is a reference, not ground truth). Without any local files, everything runs on the public
fixtures in `fixtures/<category>/public/`.

## Deploying

Univerter is a static site; it is deployed to Cloudflare Pages (`wrangler.toml`), with response headers from
`apps/web/static/_headers`. Any static host that can set the same headers works. See
[docs/deploy.md](docs/deploy.md), including the production URL to set first (`apps/web/src/lib/site.ts`) and the
release checklist.

## Licence

Univerter is released under the [MIT licence](LICENSE).

Third-party libraries keep their own licences, listed in [THIRD_PARTY.md](THIRD_PARTY.md) (checked by
`node apps/web/scripts/licences.mjs`). The LGPL components (LAME MP3 encoder, FFmpeg AAC encoder, libheif) ship
unmodified as separate files with their licence texts, so they can be replaced.
