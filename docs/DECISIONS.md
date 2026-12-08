# Univerter: design decisions

The decisions that shape Univerter, each with its reason. They are binding: change one only by editing this file with a
reason. Code comments cite them by number (D1…D25), so numbers never change; a decision that no longer applies keeps a
one-line entry.

## Background (what shaped the decisions)
- Stock `@ffmpeg/core` / `core-mt` builds are **GPL-2.0-or-later** (built with x264/x265 and `--enable-gpl`), so they
  can't ship in the app (D4, D11).
- Browser-native media paths alone are not enough for batch conversion: MediaRecorder runs in **real time** and its
  codecs differ per browser; WebCodecs plus a muxer converts faster than real time and predictably (D4).
- Slide-deck PDFs are hard input for PDF → Markdown: LibreOffice exports use OpenSymbol private-use glyphs for bullets
  and maths symbols; superscripts are separate, smaller, raised text items; slide numbers sit at a fixed position on
  every page; tables and text boxes can be interleaved in the content stream. A naive pdf.js text dump scores far below
  CloudConvert on such decks, which is why the PDF engine has its own layout analysis and a scorer (D10).

## Decisions

### D1. Monorepo tooling: npm workspaces
npm workspaces need nothing beyond Node, so contributors don't have to install extra global tooling (such as pnpm).
Workspaces: `apps/web`, `packages/core`, `packages/ui`, `packages/engines/*` (one workspace package per engine:
`pdf-md`, `pptx`, `image`, `av`, `docs`, `data`), so each engine owns its own dependencies. Node ≥ 22 required (we
develop on Node 26); TypeScript strict everywhere.

### D2. App framework: SvelteKit + `adapter-static`, Svelte 5, Vite
One prerendered route per converter at `/convert/<slug>` (entries generated from the registry), plus `/`, `/<category>/`,
`/design`. Every page is in the app shell's critical path, so the shell gets only the **light registry metadata** (ids,
labels, extensions, option schemas); putting a full converter registry or per-tool content in the shell would make every
first load pay for every converter. The search index and per-tool content load lazily. Engine code is reachable only
through dynamic `import()` inside workers.

### D3. Workers: one pool + Comlink, wrapped
Comlink alone has no progress or cancel, so `packages/core` defines the pool protocol and `apps/web` implements it:
progress via a `Comlink.proxy` callback (throttled to ~50 ms), cooperative cancel via an `AbortSignal` bridged to a cancel
message, **hard cancel** = `worker.terminate()` + respawn, an optional per-job timeout, and readable error codes. Pool size
`max(1, navigator.hardwareConcurrency - 1)`, user override. A crash in one job rejects only that job.
Contract addition: `ConverterSpec.runsOn?: 'worker' | 'main'` (default `worker`) for the few engines that need DOM APIs
(e.g. SVG rasterising, HTML parsing if no worker-safe parser fits). Also a capability probe,
`supports?(input, opts): Promise<Support>` where `Support` is `{ kind: 'native' } | { kind: 'fallback', engineId,
downloadBytes } | { kind: 'unsupported', reason }`, run per file before conversion (D4) so the UI can say "needs the
fallback engine (~X MB)" or "not supported in this browser" instead of failing.

### D4. Audio/video engine
- **Primary: WebCodecs + Mediabunny** (MPL-2.0, used unmodified) for MP4/WebM/MOV demux/mux and video/audio transcode.
- **No stock ffmpeg.wasm** (GPL). If inputs WebCodecs can't handle turn out to matter, the fallback is an **LGPL-only
  ffmpeg core** built ourselves (no `--enable-gpl`, no x264/x265), lazily loaded.
- **Never MediaRecorder** (real-time, codec-inconsistent: batch-hostile).
- **MP3 output** (audio → MP3 and video → MP3): WebCodecs can't encode MP3, so we use Mediabunny's MP3 encoder
  extension, which wraps LAME (LGPL). Its WASM ships as a separate, unmodified, replaceable file (D11).
- **GIF output** (video → GIF): `gifenc` (MIT) in a worker, frames decoded by WebCodecs in the worker. gifski is
  AGPL-3.0, so it's excluded (D11).
- WAV: our own writer. FLAC / Opus / AAC: native where the browser supports them, otherwise a licence-checked WASM
  encoder.
- **Explicit browser-support matrix** (`docs/av-support-matrix.md`): every input/output format × Chrome/Edge, Firefox,
  Safari, with the engine used for each cell (native WebCodecs, WASM encoder, fallback engine, or unsupported).
- **Capability check before choosing an engine**: probe `VideoDecoder/VideoEncoder/AudioDecoder/AudioEncoder.isConfigSupported()`
  for the exact codec config, per file, before conversion starts. The UI never fails silently: it shows the result on the
  queue row and on the tool page, e.g. "Encoded natively", "Needs the fallback engine (~X MB download)", or "Not supported
  in this browser".

### D5. Headers and CSP
All assets are same-origin, so we keep `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: require-corp`,
`Cross-Origin-Resource-Policy: same-origin` (enables SharedArrayBuffer for multithreaded WASM such as AVIF encode and any
future ffmpeg-mt; `credentialless` isn't needed and isn't in Safari). CSP baseline:
`default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; img-src 'self' blob: data:;
media-src 'self' blob:; font-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'; form-action 'none';
frame-ancestors 'none'`. **No analytics of any kind.** The Playwright no-network test enforces it.

How it's delivered:
- **Pages:** SvelteKit `csp` (mode `hash`) in `apps/web/vite.config.ts` emits the policy as a `<meta http-equiv>` tag with
  hashes for SvelteKit's inline bootstrap, so no `'unsafe-inline'` scripts. A header CSP on HTML would block that bootstrap,
  so the HTML header policy in `static/_headers` carries only what a meta tag can't: `frame-ancestors 'none'`.
- **Workers and JS chunks:** a worker's CSP comes from its own script response, so `/_app/*` gets the full strict policy as a
  header in `static/_headers` (builds put workers in `/_app/immutable/workers/`).
- **Isolation headers:** `static/_headers` in production; Vite `server`/`preview.headers` for assets in dev, and
  `src/hooks.server.ts` for page responses in dev (SvelteKit pages don't get Vite's headers). Verified in headless Chrome:
  `crossOriginIsolated === true`, `SharedArrayBuffer` available.
- The theme override runs from `static/theme-init.js` (an external script, allowed by `'self'`), not an inline script.

### D6. Offline
SvelteKit `src/service-worker.ts`: precache the shell (`build` + `files`, minus engine assets); cache-first runtime cache
with a versioned name for `/engines/**` (WASM, pdf.js worker, traineddata) on first use; immutable hashed chunks
cache-first. Playwright test: load, go offline via CDP, reload, convert. A broken service worker fails silently (the
site still works online), so "works offline" is only a promise if a test checks it on every run.

### D7. Downloads
`client-zip` (MIT, streaming, store-only: most outputs are already compressed) for "Download all (.zip)" and for
multi-file outputs (PDF→MD with images). File System Access `showDirectoryPicker` for "Save to folder…" (Chromium),
writing each file as it finishes. Blob URL + `<a download>` for single files and auto-download; revoke URLs after use.
Base names kept, collisions → `name (1).ext` (logic in `packages/core`).

### D8. Design system: soft tactile
A file converter is a utility people use in passing, so the look is calm and friendly rather than loud, with a few
tactile, hard-edged touches where physical feedback helps (the main action, keys, focus). Tokens live in
`packages/ui/src/styles/tokens.css`; contrast for every pair is in `docs/design-contrast.md` (0 failures, both themes).
- **Soft by default:** cream paper `#FAF5EA`, warm ink `#1E1B16`, **1px hairline** borders (ink at 10% / 20%), **blurred soft
  shadows** (xs → xl), **rounded corners** (8 / 12 / 18 / 26 px, pills for badges and progress), hover = a 1px lift + a larger shadow.
- **Big heavy display titles:** Bricolage Grotesque 800, `clamp(44px … 88px)`, tracking −0.04em, leading 0.92.
- **Pastel category colours** (ink text passes AA on all): documents `#FBE38A`, images `#FFB5CF`, audio `#A8E6A1`, video `#A9D4FF`,
  data `#FFB98A`; on-device badge lavender `#D9CCFF` with a lock icon; brand accent **deep teal** `#0B6E68` (links, focus) with
  pastel teal `#BDEDE4` as the default slab colour on pages without a category. Dark theme: warm near-black paper, deepened pastels,
  same grammar.
- **Category tints** for large areas (hero, drop zone, drag-over, selected rows) are **explicit tokens per category and per theme**
  (`--color-cat-<name>-tint` / `-tint-strong`), never `color-mix()` at runtime: light = 22% / 40% of the pastel over the surface;
  dark = hand-picked darker, desaturated versions, because mixing a pastel into near-black turned lemon olive. Checked visually for
  all five categories and the neutral page in both themes, and for contrast (all pass; dark `--color-ink-subtle` raised to `#ADA596`).
- **Hard-offset touches, only these three:**
  1. **Primary button:** ink fill on a `3px 3px 0` pastel slab (the page's category colour); hover lifts 1px onto a 4px slab;
     `:active` sinks `translate(3px,3px)` with the slab collapsing to 0 over 80 ms.
  2. **Keycaps** (`kbd`): mono, 1px control border, `1.5px 1.5px 0` hard shadow.
  3. **Focus ring:** 3px teal outline, 2px offset, `:focus-visible` only (dark-ink ring on pastel fills in dark mode); text fields
     instead get a `3px 3px 0` teal hard-offset focus shadow.
- **Accessibility guard rails the soft look needs:** hairlines are only for decorative container edges. Form controls (inputs,
  selects, toggles, checkboxes) use `--color-control` (`#8D8576`, ≥ 3:1 per WCAG 1.4.11). Text colours, including muted and subtle,
  all pass 4.5:1; `--color-ink-faint` is decorative only. Never use colour alone for state (selected chips also get a check or
  weight change). `prefers-reduced-motion` removes all movement.
- Fonts: **Bricolage Grotesque** (variable, OFL) for display and body, **IBM Plex Mono** (OFL) for file names/sizes, self-hosted
  woff2, Latin subset. Font bytes are tracked separately from the shell budget (target ≤ 80 KB woff2 on first paint).
- Components are restyled soft: e.g. ProgressBar is a rounded pill with soft diagonal stripes while working; DropZone is a
  tinted, rounded panel (no dashed border) whose tint deepens on drag-over. All of them are shown at `/design`.

### D9. Shell budget
"App shell" = HTML + JS + CSS for `/` and for a `/convert/*` page, gzipped, ≤ 150 KB. Fonts measured separately (D8).
Engines excluded (lazy). Checked by the budget e2e test (`UNIVERTER_LIGHTHOUSE=1 npx playwright test --project=prod-chrome budget`).

### D10. PDF→MD engine and scorer
`pdfjs-dist` (Apache-2.0) in a worker; **no mupdf.js** (AGPL). Scorer: `scripts/score-md.ts` (plain Node, no
dependencies); it scores structure (headings, lists, superscripts, tables, text) and counts weighted defects such as
private-use glyphs, stray slide numbers, picture-text blocks and heading jumps. CloudConvert output is used as a
reference (not ground truth); public fixtures have exact expected output (`fixtures/pdf/public/*.expected.md`).
Targets: on real slide decks, match or beat CloudConvert's own score per file with far fewer weighted defects; public
fixtures ≥ 0.90 overall except `scanned-page` (OCR off by default). The public fixtures include a **positioned
two-column PDF** whose content stream order differs from reading order. Symbol / OpenSymbol glyph mapping lives in
`packages/engines/pdf-md/src/symbol-font-map.ts`.

### D11. Licences
- Permissive (Apache/MIT/BSD/ISC): fine. `THIRD_PARTY.md` lists every runtime dependency with its licence; add a row when
  you add a dependency. `node apps/web/scripts/licences.mjs` fails when a shipped package has no row.
- **LGPL** (`libheif-js`, the LAME and FFmpeg AAC encoders): shipped **unmodified, as separate lazily loaded files** with
  licence text and a source link, so they stay replaceable. That is the only way LGPL code enters the app.
- **MPL-2.0** (Mediabunny, D4): used unmodified; any change to its files would be published.
- **SheetJS**: npm's `xlsx` 0.18.5 is stale (2022) and has published advisories, so we install SheetJS CE (Apache-2.0)
  from the official pinned tarball `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz` at dev time and bundle it from
  our origin. Fallback: `exceljs` (MIT).
- **tesseract.js**: every path (`workerPath`, `corePath`, `langPath`) self-hosted; `workerBlobURL: false`; traineddata
  served from our origin and cached by the service worker. Tessdata models are Apache-2.0.
- **GPL / AGPL**: never in the bundle. A dual-licensed package (e.g. jszip, MIT OR GPL) is used under its permissive
  licence.

### D12. Testing
Vitest per package (fixture in → expected out), Playwright for e2e (every converter, 30-file mixed batch, no-network,
offline, mobile viewport), Lighthouse budget (perf ≥ 95, a11y = 100). Private or large test files go in
`fixtures/<category>/local/` (gitignored); the local-corpus tests run over them when present and skip otherwise.

### D13. Third-party material stays out of the repository
No third-party code, assets or copy enters `apps/` or `packages/` except through declared dependencies (D11). Design or
architecture research is written up in our own words; raw captures of other sites are never committed or shipped.

### D14. PDF → Markdown: slide subtitles
Slide decks: `#` once for the deck title, `##` for every slide title, and `###` **only** for a real subtitle: short,
directly under the slide title, the second-largest text on the slide. Never for body text.

### D15. OCR on picture-of-text slides
- Setting **"OCR: Off / Ask (default) / Always for picture-of-text slides"**, remembered like other defaults.
- *Ask*: convert without OCR; when slides (or scanned pages) are pictures of text, the queue row says so and offers a
  one-click **"Read N slides with OCR"** button that re-converts just that file with OCR (via the core `Suggestion`
  contract: a row-only option override, never a change to saved defaults).
- OCR only ever reads picture-of-text slides and scanned pages, **never photos or charts**.
- *Always*: OCR picture-of-text slides automatically. *Off*: no OCR, no prompt.
- The scorer runs in both modes (OCR off and on).
- Regression tests (the scorer can't see these) must cover: σ² never `σ2` (superscripts), no spaces before
  punctuation, numbered items never mixing bullet and non-bullet. Synthetic fixtures always; local files when present.

### D16. WebM codec
Advanced option "Codec: Auto / VP9 / VP8"; Auto = VP8 in Firefox at ≥ 720p (VP9 is ~3× slower than real time there),
VP9 elsewhere.

### D17. Spacing before punctuation is language-aware
PDF → Markdown removes an ordinary space before `? : ; !` (and inside brackets) for English and other non-French text,
never in numbers, code or URLs. When the document **or the paragraph** is French (declared `/Lang` / structure `lang`
first, otherwise a per-paragraph function-word heuristic; short paragraphs follow the document default; a lone accented
name doesn't flip a paragraph), the space before `? : ; !` is kept exactly as in the PDF, regular or no-break. Covered by
public French fixtures with exact expected output (declared-language and heuristic paths).

### D18. PDF → Markdown: table screenshots, images, OCR cleanup
1. **Table screenshots**: picture-of-text tables are rebuilt as Markdown tables from OCR word boxes. They follow the D15
   OCR modes (Off / Ask / Always). Two general rules keep this safe: (a) OCR only fills a picture and never replaces,
   trims or moves the PDF's real text (a test fails if any real-text heading or line changes when OCR runs); (b) a table
   picture becomes a Markdown table only when rows and columns line up cleanly, otherwise the slide stays exactly as
   without table OCR (no mixed-column fallback).
2. **"Include images" on**: vector charts and diagrams are exported as images (rendered regions), and an equation the
   engine can't read confidently is exported as an image instead of the `*[Equation]*` placeholder. With images off,
   output is unchanged.
3. **General OCR cleanup** (OCR'd text only, never the PDF's real text): correct OCR'd words against words that already
   appear in the same PDF's real text, plus common joins such as "ofa" → "of a". **No subject-specific rules** (no
   domain vocabulary, no σ/β fixes): the converter has to work for documents on any subject.
4. LaTeX output: later, as an optional setting (see "Later").

Each of these features can be switched off on its own for diagnosis (`node scripts/run-pdf-md.ts --disable <feature>`;
internal flags, not user options).

### D19. Generalisation checks
The PDF converter was checked on held-out documents it was never tuned on. A fix is kept only if its cause is general
and it is covered by made-up (synthetic) fixtures; no rule may target one specific document.

### D20. Image credit lines follow "Include images"
- A **credit line** is a line whose content is only a credit label (Image, Images, Photo, Credit and the like, incl.
  French equivalents) followed by links, with no other words.
- Include images **on**: credit lines appear, placed next to their picture. **Off**: they are left out.
- `Source:` lines with real text are citations, not credits: always kept, even with a link. Video links and any other
  links in slide text stay as they are. Made-up test slides cover each case.
- PowerPoint's automatic image attribution ("This Photo/Picture by … is licensed under …") is also a credit line,
  matched on that fixed wording only.

### D21. Univerter's own licence
Univerter is released under the **MIT licence** (`LICENSE` at the repository root). Third-party components keep their own
licences, listed in `THIRD_PARTY.md`. The LGPL components it lists (libheif-js for HEIC decoding, the LAME MP3 encoder,
the FFmpeg AAC encoder) ship unmodified as separate, lazily loaded, replaceable files with their licence texts (D11);
Mediabunny and its encoder wrappers are MPL-2.0, used unmodified.

## Later (approved, not scheduled yet)
- **PPTX → PDF: not built.** Only LibreOffice compiled to WASM is good enough on real decks (JS renderers lose
  σ/equations and break layouts), but the prebuilt needs `'unsafe-eval'`, ships GPL-2 fonts and is a ~50 MB,
  desktop-only download (~1 GB RAM). **If revisited:** our own reproducible LibreOffice build (no `'unsafe-eval'`, our
  own permissive fonts, roughly half the download; about 1.5–3 weeks with CI). No "text handout" PDF either: PPTX →
  Markdown then Markdown → PDF covers that. A simplified PPTX → PDF prototype handled text, bullets, tables,
  superscripts and pictures, but old Equation Editor objects exist only as WMF/EMF previews, which browsers can't
  display.
- **PDF → Markdown LaTeX output:** an optional setting for equations as `$…$` (D18).
- **Password-protected PDFs:** a local password prompt on the queue row (pdf.js `getDocument({ password })`). The
  password is never stored (not in settings, not in history, not logged) and never sent anywhere; wrong password asks again.
- **Markdown → PDF CJK/emoji:** a lazily loaded Noto subset, fetched from our origin only when such characters appear.

### D22. Textless pages and wrapped tables
- Style differences from CloudConvert (which lines are headings, bold inside headings) are **left as they are; D14 stays.**
- **A. Pages with no text layer** are handled per picture: a picture of text (incl. a whole slide pasted as one
  picture) is read by OCR Always and offered by Ask; a photo becomes `*[Figure]*` with no OCR note. "Turn on OCR"
  appears only when OCR is Off or Ask and the page really looks like text; a test guarantees it never appears with
  OCR Always.
- **B. Document tables whose cells wrap over several lines** are rebuilt as tables (row/week numbers stay in their
  cells, header cells never become headings), and an unruled table's header words that belong to two columns are no
  longer merged into one cell.
- Both are general rules, built and tested on made-up files only.

### D23. PowerPoint input
- **PPTX → Markdown and PPTX → plain text**, read straight from the .pptx XML: slide titles, bullet levels, real tables,
  images (with "Include images"), and speaker notes under each slide in a clearly marked "Notes" block (option to
  leave them out). PDF → Markdown rules apply where they fit: one `##` per slide (D14), credit lines (D20),
  symbol-font mapping, French-aware spacing (D17). Picture-of-text slides use the same OCR modes and one-click
  "Read N slides with OCR" (D15).
- **.ppt** (PowerPoint 97–2003) is recognised by extension only (its signature is shared with .doc/.xls) and gets a
  clear "save it as .pptx first" message.
- Test decks: made-up decks per case in `fixtures/pptx/public/`; your own decks in `fixtures/pptx/local/` (gitignored)
  are run by the local-corpus tests when present.
- **PPTX → PDF:** not built (see "Later").
- On-device only, no GPL/AGPL, lazy-loaded, no new network requests, batch and "Download all" as for every format.
- *Output rules (PPTX only; PDF output byte-identical):* emphasis covers words only (punctuation stays inside the
  markers, as written, unless a letter or digit touches it from the other side: `**Note:**`, `_Key term_—a`; a
  punctuation-only run takes its neighbours' shared style; brackets and math symbols never); a sentence broken across
  lines of one text box is joined when the line shows it runs on (an unclosed bracket, a last word a sentence cannot
  end on, a next line starting with a lower-case word), never into a line with its own bullet or number, a tab row, a
  URL or after a one- or two-word label; labels of a drawing (lines / connectors / arrows, a group, or text on a
  picture or chart) become `*[Figure]*` plus one line of labels joined with " · " (bare number / percentage ticks and
  single letters dropped; placeholders, paragraphs and formulas outside the drawing never taken); on a line with "=",
  "(a + b )n" is a typed exponent `(a + b)<sup>n</sup>`; a table screenshot OCR reads below 75 mean word confidence or
  with > 20 % garbage cells is `*[Table image]*` (its picture with "Include images").

### D24. Shared engine code must not change another engine's output
PowerPoint input reuses PDF → Markdown code (OCR, symbol mapping, spacing rules); adding it left PDF output
byte-identical, and any change to shared code must keep both engines' tests passing.

### D25. No file stays "converting" forever
- **Measured** with an opt-in stress test (`apps/web/tests/local-stress.prod.spec.ts`, `UNIVERTER_STRESS=1`: a batch of
  real slide decks from `fixtures/*/local/` plus OCR re-runs, several batches at once): before the fix, Firefox froze
  about 1 run in 25, always at "91% Loading OCR" (the OCR re-run). Healthy files never went more than 5.8 s without
  progress (145+ runs).
- **Cause 1, fixed:** tesseract.js 7 swallows a failure while loading the language data or initialising (its start-up
  chain ends in `.catch(() => {})`), so `createWorker()` never settles. Proven by forcing the language-data download to
  fail: the old build hangs at "91% Loading OCR" in Firefox and Chrome; the new one finishes in 0.4 s with "OCR could
  not start…". OCR start-up now turns such errors into a rejection and retries once (`startTesseractWithRetry`), and
  reports its steps ("Loading OCR (language data 40%)"). Regression test: `apps/web/tests/ocr-failure.prod.spec.ts`.
- **Cause 2, contained:** a genuine hang inside tesseract recognition in Firefox under load (no error, no progress;
  about 1 run in 25 of an OCR re-run, never in Chrome or WebKit). Root cause not found (candidates: memory pressure,
  the relaxed-SIMD core). The watchdog restarts the file on a fresh worker and the retry has succeeded every time.
  Follow-ups are under "Known issues".
- **Stall watchdog** (core `pool.ts`, `executor.ts`, `queue.ts`): a job with no progress for its limit is stopped, its
  worker terminated and replaced, and the row restarted once ("No response, restarting…"); a second stall fails it as
  **"Stopped responding"** with Retry. Limits (`DEFAULT_STALL`): 30 s + 4 s per MB of input (max 10 min), plus 60 s before
  the first progress report (engine download and start-up). OCR recognition sends heartbeats, so a long but healthy
  OCR job is not a stall. Tested with a fake engine that hangs on purpose (core unit tests; dev e2e with "hang.txt").
- PPTX (D23): its OCR uses the PDF engine's `browserOcr`, so it has the start-up fix and retry, reports the start-up
  steps and sends recognition heartbeats (otherwise a slow language download or a long table read could look like a
  stall). The download-failure test passes for a deck in Chrome, Firefox and WebKit.

### D26. pdf.js's legacy build everywhere, and no empty file when text goes missing
- **Found** by the desktop app's GitHub check on macOS 15, whose system WebKit is about Safari 18.6: every PDF became an
  empty Markdown file with no error. pdf.js 6.5's modern build calls `Map.prototype.getOrInsertComputed` and
  `Math.sumPrecise`, recent built-ins that engine lacks. Each page failed, the engine skipped failed pages ("one
  unreadable page should not sink the document") and wrote what was left: nothing. The website ran the same code, so
  visitors on an older Safari got the same result.
- **Fix:** every pdf.js import (PDF → Markdown/Text, PDF → images, their pdf.js worker) uses
  `pdfjs-dist/legacy/build`, same version 6.5.438. It brings its own polyfills, used only where a built-in is missing.
  Only the legacy worker ships (`/engines/pdfjs/pdf.worker.min.mjs` and the bundled `?url` copy); the modern one is gone,
  not kept alongside. The Node runners already used the legacy build, so the app and the reference now run the same code.
- **Guard:** if pdf.js failed on any page, or the selected pages have text, and the result is still empty, the row shows
  "This PDF's text couldn't be read, so no empty file was saved…" instead of saving an empty file (`guardEmpty` in
  `convert.ts`). A PDF that really has no text and no errors (blank pages) still converts. Test:
  `packages/engines/pdf-md/src/empty-guard.node.test.ts` (reproduces the bug in a Node process without the two built-ins).
- **Proof modern browsers are unchanged:** 155 outputs per browser (the 30 public PDFs as Markdown, Markdown with OCR
  Always, Markdown with images and as text; the 9 private lectures as Markdown with the OCR offer used, and as text) were
  byte-identical before and after in Chrome, Firefox and WebKit (465 of 465). Conversion time of the 5 largest PDFs
  (median of 14 runs each, builds alternated): between 3.6% faster and 3.3% slower in every browser, so no slowdown over
  the 10% limit. The legacy files are a little larger (gzip: main library 137 → 156 KB, worker 380 → 396 KB), loaded once
  per engine worker.

## Known issues (PDF → Markdown)
- **Key/value lists** come out as lines ("Coupon 5%") rather than a table; in the untagged fixture some rows join into
  one paragraph. **Accepted** as fine for notes.
- **Column-ruled tables** (vertical lines between columns, rows not ruled, cells wrapping): not rebuilt; D22 B needs at
  least 3 horizontal rules. Seen in real documents (schedules, assessment grids). A general fix would need made-up
  column-ruled tables.
- **Firefox OCR recognition hang (D25 cause 2)**, contained by the watchdog, which restarts the file after ~34 s. Ideas:
  1. Experiment: memory pressure. Rerun the stress test (`local-stress`, `UNIVERTER_STRESS=1`) in Firefox with fewer
     parallel batches / a lower pool size and see whether the hang rate (≈1 in 30) drops.
  2. Experiment: force tesseract's other core build in Firefox (the plain SIMD or non-SIMD `tesseract-core-*-lstm`
     instead of the relaxed-SIMD one it picks) and compare hang rates.
  3. Faster recovery: when one picture's recognition stops sending progress, terminate only the OCR worker, start a
     fresh one and re-read just that picture, instead of restarting the whole file.
- **Offline OCR after a first visit (PDF and PowerPoint).** If OCR is first used on the very first page load, its files
  (tesseract worker, core, language data) come from the network and are not cached, so offline OCR then fails with
  "OCR could not start" (the file still finishes, without OCR) until OCR has been used once on a later visit. Once the
  service worker controls the page, offline OCR works for both formats (checked on a live deploy in Chrome).
  Likely cause: the conversion workers start before the service worker takes control (it claims pages only after
  its install), and workers created earlier stay outside it. Fix idea: when control arrives (`controllerchange`),
  replace idle conversion workers and re-fetch through the cache the engine files already used; add a first-visit
  offline e2e test.
- **Damaged MP4 message:** mediabunny and its encoders are pinned to 1.66.3 (the 14-day rule), which reads a
  truncated MP4 as having no track, so the row says "This file has no video track." (or "This video has no sound."
  for MP3) instead of "This file looks damaged or incomplete." The file still fails cleanly. Upgrading to 1.66.5 fixes
  it: then restore the `corrupt-input` expectation in `packages/engines/av/src/engine.browser.test.ts` and the damaged
  MP4 case in `apps/web/tests/lib/cases.ts`.
- **Cosmetic Markdown differences** (the scorer ignores them, output renders the same): code fences carry no language
  tag (`code-blocks`); italics written `_x_` not `*x*`; table header cells bold with a `| --- |` separator
  (`table-and-lists`); nested bullets indented 2/4 spaces, not 3/6. Optional.

## Open items
- **Deploy:** the host must serve `.mjs` as JavaScript (libheif's bundle and pdf.js's worker are `.mjs`).
  `apps/web/scripts/serve-build.mjs` serves a build the way the host should (applies `_headers`, gzip, 404.html).
  Deployment is on Cloudflare Pages; test deploys carry a temporary `X-Robots-Tag: noindex` that is removed for a
  production deploy (docs/deploy.md, "Release checklist").
- **Credits page:** an in-app "Open-source licences" page generated from THIRD_PARTY.md, linking the licence files under
  `/engines/**/licenses/` and crediting LAME (lame.sourceforge.io), as its licence page asks.
- **AV memory:** have the AV probe report `peakMemoryBytes` from duration/format (bytes alone misjudge WAV output).
- **Docs/data engines:** move their progress-label warnings to `ctx.warn` (rows show `OutputFile.notes` already).
- **Supply chain.** Installs always use `npm ci` from the lockfile; a new dependency or an update needs a reason and a
  `THIRD_PARTY.md` row (D11). Brand-new releases are the usual vehicle for hijacked packages, so
  `node scripts/check-deps.mjs` (part of the release checklist) flags every installed package version published less
  than 14 days ago and prints the newest older release to pin via root `overrides`; it also lists deprecated or
  unpublished versions and runs `npm audit`. Its suggestion is per package, so check that every pin still satisfies
  the ranges the other pinned packages declare (e.g. vite and rolldown, SvelteKit and devalue): a mismatched pair can
  build broken chunks. Root `overrides` hold the first release's pins (the 14-day pin-back, plus `linebreak`,
  `@noble/hashes`, `@mixmark-io/domino`); revisit them as the newer releases age. minimatch stays at 11.0.10 (older
  11.x releases have advisories); it is only used by the Lighthouse script's glob.
- **QA leftovers:** Firefox opens downloaded WebP/AVIF/SVG/XML in a new tab after saving (browser handling; low); WebKit's
  invalid-JSON message has no line number (low); the worker-crash test can't run in Firefox (harness). libheif check:
  the chunk next to it holds only our `heic.ts` calling its API; no libheif-js code is bundled (D11 holds).
- **PDF → Markdown in the app:** the app's output is checked byte-identical to the engine's in Chrome, Firefox and
  WebKit (`apps/web/tests/pdf.prod.spec.ts`).
- **Private test files** live only in `fixtures/<category>/local/` (gitignored) and are never committed.
