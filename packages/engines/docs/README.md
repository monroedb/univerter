# @univerter/engine-docs

DOCX/HTML → Markdown, Markdown → HTML/PDF, PDF → PNG/JPG. Everything runs in a Web Worker and each conversion
lazily imports only its own libraries (minified+gzip, measured with esbuild): Markdown → HTML 19 KB, HTML → Markdown
73 KB, DOCX → Markdown 173 KB, Markdown → PDF 347 KB + ~25 KB per font file used, PDF → images 156 KB + the pdf.js
worker (396 KB, served from `/engines/pdfjs/`; both pdf.js's legacy build since D26, was 138 KB + 380 KB).

- **HTML parsing in a worker** (no `DOMParser` there): domino (`@mixmark-io/domino`, BSD-2-Clause), the
  spec-compliant HTML5 parser turndown itself uses under Node. Chosen over linkedom because real-world HTML is often
  malformed and domino builds the same tree a browser would; over `runsOn: 'main'` because conversions must never
  block the UI. It never runs scripts or fetches anything. After parsing, `dom.ts` removes scripts, styles, frames,
  forms, media, hidden content and every attribute except the few Markdown needs, and drops `javascript:`/`file:`/
  non-image `data:` URLs. Pages with one `<main>` (or one `<article>`) convert just that.
- **HTML/DOCX → Markdown**: turndown + the Joplin GFM plugin (tables, task lists, `~~`), `-` bullets, fenced code
  with the language, `<sup>/<sub>` kept as HTML. CommonMark keeps tables/strikethrough as attribute-free HTML.
  DOCX goes through mammoth (`externalFileAccess: false`); Word tables get their first row as header. "Include
  images" writes `images/image-N.ext` (deduplicated) as extra outputs referenced relatively.
- **Markdown → HTML** (marked): raw HTML is **escaped**, except an allowlist of formatting tags (`sup sub kbd br
  details summary mark u …`) re-emitted **without attributes**; link/image URLs other than http(s)/mailto/tel/relative
  (and raster `data:image/*` for images) are dropped. The standalone page has a CSP meta (`default-src 'none'`, no
  scripts), small light/dark/print CSS and heading ids.
- **Markdown → PDF**: pdfmake (MIT) in the worker. Real text (selectable, searchable), embedded subsetted fonts
  (Source Serif 4 / Source Sans 3 / Source Code Pro, OFL, WOFF files from `@fontsource` emitted by Vite on our origin),
  fetched per Unicode subset only when used (Latin, Latin-ext, Greek, Cyrillic, Vietnamese). Headings get PDF
  destinations and bookmarks, `#anchor` links jump to them, tables/code/quotes/task lists, page numbers, A4/Letter,
  never a heading alone at a page bottom. pdfmake's URL policy denies all network access: only `data:` images are
  embedded (GIF/WebP re-encoded to PNG); other images become `[alt]`. Glyphs outside those scripts (CJK, emoji) are
  not covered (boxes).
- **PDF → PNG/JPG**: pdf.js on an `OffscreenCanvas` in the worker (custom canvas factory, no-op SVG-filter factory,
  the worker's `FontFaceSet` for fonts). 72/150/300 dpi, page range, JPG quality, `name-page-001.png`. Pages over
  40 MP or 16 000 px per side are scaled down (progress label says so). `password-protected`, `corrupt-input` and
  out-of-range pages (`invalid-options`) are reported plainly; cancel aborts the current page render.

Assets: pdf.js URLs default to `/engines/pdfjs/` (`engine-assets.json`; same files as pdf-md's), overridable with
`configureDocsAssets()`. Fonts: `src/fonts.generated.ts` from `node scripts/gen-fonts.mjs`.

Tests: `npm test -w @univerter/engine-docs` (Node unit tests + `*.browser.test.ts` in a real worker, Chrome).
Fixtures: `fixtures/docs/public/` (see its SOURCES.md); your own files in `fixtures/docs/local/` are picked up.
