# Univerter

A free, fast file converter that runs entirely on your device. Files are never uploaded: every conversion happens in
your browser (or the Mac app), in background workers, with WebAssembly and the platform's own codecs. No accounts, no
limits beyond your device, and it works offline.

- **Website:** [univerter.app](https://univerter.app)
- **Mac app:** [univerter.app/download](https://univerter.app/download/) (macOS 14 or newer, Apple Silicon and Intel)

Drop 50 files, convert them all, and get them back in one zip. Batch conversion and batch download are first-class.

## Features

- **Batch everything:** drop many files or a whole folder, pick a format per file or per type, convert all at once,
  download one zip (or save into a folder).
- **PDF → Markdown** that understands slide decks and documents: headings, lists, tables, superscripts and equations,
  optional OCR for slides that are pictures of text, and optional image export.
- **PowerPoint → Markdown / text:** titles, nested bullets, tables, speaker notes, equations and pictures of tables.
- **Works offline** once loaded (website) or from the first launch (Mac app).
- **Mac app:** drop files on the Dock icon, use Open With in Finder, and save results next to the originals.

More than 70 conversions, each with its own page at `/convert/<from>-to-<to>/`:

| Category | Conversions |
|---|---|
| Images | PNG, JPG, WebP, AVIF, BMP, HEIC → each other (where it makes sense); GIF → PNG; SVG → PNG |
| Audio | MP3, WAV, FLAC, OGG, M4A (AAC) → each other |
| Video | MP4, MOV, WebM → MP4 / WebM / GIF / MP3 |
| Documents | PDF → Markdown, text, PNG, JPG; PowerPoint (.pptx) → Markdown, text; DOCX → Markdown; HTML → Markdown; Markdown → HTML, PDF |
| Data | CSV, JSON, YAML, XML → each other; XLSX → CSV, JSON |

Browser support per converter (Chrome, Firefox, Safari/WebKit): [docs/browser-support.md](docs/browser-support.md).
When a browser can't do a conversion, Univerter says so up front instead of failing silently.

## Privacy

- Nothing about your files (bytes, names, metadata) leaves your device. The Content Security Policy only allows
  connections to the site itself, and every script, font, WebAssembly module and OCR model is served from the same
  origin.
- No analytics, no third-party scripts, no cookies. Settings stay in your browser.
- The Mac app makes no network requests except an update check, and only if you allow it on first launch (or choose
  Check for Updates…).
- The end-to-end tests fail if anything requests another origin or sends a non-GET request.

## Build from source

Requires Node ≥ 22.18 and npm.

```sh
npm ci                      # exact versions from package-lock.json
npm run dev                 # dev server (copies engine assets to apps/web/static/engines/ first)
npm run build               # production build → apps/web/build/
node apps/web/scripts/serve-build.mjs   # serve the build like the production host (applies _headers), port 4400
```

The Mac app needs Rust and the Tauri CLI as well: see [apps/desktop/README.md](apps/desktop/README.md).

### Layout

```
apps/web/                 SvelteKit app (static, prerendered): routes, batch queue, service worker, e2e tests
apps/desktop/             the Mac app (Tauri 2, Rust) around the same UI and engines
packages/core/            contracts (ConverterSpec, Engine), registry, worker pool, queue, naming, errors
packages/ui/              design system (tokens, components), shown at /design
packages/engines/pdf-md/  PDF → Markdown / text (pdf.js, optional tesseract.js OCR)
packages/engines/pptx/    PowerPoint (.pptx) → Markdown / text (reads the slide XML; OCR shared with pdf-md)
packages/engines/image/   images (browser codecs first, jSquash / libheif WebAssembly fallbacks)
packages/engines/av/      audio and video (WebCodecs + Mediabunny; LAME, FFmpeg AAC, libFLAC encoders)
packages/engines/docs/    DOCX / HTML / Markdown / PDF documents
packages/engines/data/    CSV / JSON / YAML / XML / XLSX
scripts/                  PDF → Markdown scorer and runner, PPTX runner, dependency checks, Mac app tooling
fixtures/                 public test files per category (fixtures/<category>/public/)
docs/                     decisions (DECISIONS.md), engine notes, design system, deployment, the Mac app
```

Every converter is a `ConverterSpec` registered in the app's registry; its engine loads lazily inside a worker from
the pool, so the app shell stays small (about 110–130 KB gzipped). Design decisions and their reasons are in
[docs/DECISIONS.md](docs/DECISIONS.md).

### Tests

```sh
npm test                                    # unit tests in every workspace, plus the scorer's self-tests
npm run check                               # type checks
cd apps/web && npx playwright test          # e2e: every converter in Chrome, Firefox and WebKit, batch, offline,
                                            # mobile, no-network (about 5 minutes; builds the app first)
UNIVERTER_LIGHTHOUSE=1 npx playwright test --project=prod-chrome budget   # Lighthouse + app shell budget
UNIVERTER_LARGE=1 npx playwright test --project=prod-chrome memory.large  # large files (needs ffmpeg locally)
node scripts/run-pdf-md.ts [--ocr always]   # run PDF → Markdown over fixtures/pdf and score the output
node scripts/run-pptx.ts <file.pptx>        # run PowerPoint → Markdown on one file
```

Firefox and WebKit for Playwright: `npx playwright install firefox webkit`.

**Your own test files.** Put them in `fixtures/<category>/local/` (for example `fixtures/images/local/` for HEIC
photos, `fixtures/pdf/local/` for PDFs, `fixtures/pptx/local/` for decks). That folder is git-ignored, and the
local-corpus tests (`packages/engines/pdf-md/src/local-corpus.node.test.ts`,
`apps/web/tests/local-corpus.prod.spec.ts`) pick its files up when present and skip when it's empty. To score your own
PDFs against another converter's output, put that output as `<name>.cloudconvert.md` next to `<name>.pdf` and run
`node scripts/score-md.ts --candidates <output dir> --refs fixtures/pdf/local` (a reference, not ground truth; see
[docs/pdf-md-engine.md](docs/pdf-md-engine.md)). Without local files, everything runs on the public fixtures.

## Contributing

Issues and pull requests are welcome.

- Before a pull request: `npm run check`, `npm test`, and the e2e suite for anything that touches conversions or the
  UI. Changes to a converter engine must keep the other engines' outputs byte-identical (see D24 in
  [docs/DECISIONS.md](docs/DECISIONS.md)).
- Dependencies: exact versions in `package-lock.json`, `npm ci` only, and no package version published less than 14
  days ago (`node scripts/check-deps.mjs`). No GPL or AGPL dependencies; LGPL code only as separate, replaceable files.
  The Mac app's Rust crates follow the same rules (`node scripts/check-crates.mjs`, `cargo deny`).
- New third-party code gets a row in [THIRD_PARTY.md](THIRD_PARTY.md) (`node apps/web/scripts/licences.mjs` checks it).
- Never commit private or copyrighted test files: use `fixtures/<category>/local/`. Test files you add to
  `fixtures/<category>/public/` must be your own or freely licensed (see each folder's `SOURCES.md`).
- Security issues: please use GitHub's private vulnerability reporting rather than a public issue.

## Deploying

Univerter is a static site, deployed to Cloudflare Pages with response headers from `apps/web/static/_headers`. Any
static host that can set the same headers works. See [docs/deploy.md](docs/deploy.md), including the production URL to
set first (`apps/web/src/lib/site.ts`).

## Licence

Univerter is released under the [MIT licence](LICENSE).

Third-party libraries keep their own licences, listed in [THIRD_PARTY.md](THIRD_PARTY.md). The LGPL components (LAME
MP3 encoder, FFmpeg AAC encoder, libheif) ship unmodified as separate files with their licence texts, so they can be
replaced.

## Support

Univerter is free, with no ads. If it saves you time, you can
[buy me a coffee](https://buymeacoffee.com/monroedb).
