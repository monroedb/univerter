# Third-party software

Every runtime dependency that ships to users, with its licence. Univerter itself is MIT-licensed (LICENSE); these keep
their own licences. Add a row when you add a dependency (docs/DECISIONS.md D11, D21). Dev-only tools (Vite, TypeScript,
svelte-check, Vitest, Playwright) are not shipped and are listed separately.

## Shipped in the app

| Package | Version | Licence | Used for | Notes |
|---|---|---|---|---|
| svelte | 5.60.x | MIT | UI framework runtime | |
| clsx, devalue | 2.1.1 / 6.0.4 | MIT | Class-name helper (Svelte), data serialisation (SvelteKit) | Dependencies of svelte / @sveltejs/kit, bundled in the shell |
| @sveltejs/kit | 3.5.x | MIT | Router, prerendering, service worker hooks | |
| comlink | 4.4.x | Apache-2.0 | Worker RPC for the engine pool | |
| @fontsource-variable/bricolage-grotesque | 5.3.x | OFL-1.1 (font), MIT (package) | Display and body typeface, self-hosted | |
| @fontsource/ibm-plex-mono | 5.3.x | OFL-1.1 (font), MIT (package) | Mono typeface, self-hosted | |
| @lucide/svelte | 1.88.x | ISC | UI icons (tree-shaken per icon) | |
| client-zip | 2.6.0 | MIT | Streaming "Download all (.zip)" | |
| pdfjs-dist | 6.5.438 | Apache-2.0 | PDF parsing (PDF→MD/TXT), rendering (PDF→images) | Bundles openjpeg/jbig2/qcms/quickjs WASM; their licences ship in `/engines/pdfjs/` |
| tesseract.js | 7.0.0 | Apache-2.0 | OCR for picture-of-text slides and scanned pages, in PDF and PowerPoint input (only when OCR runs) | Worker, core and language data self-hosted at `/engines/tesseract/`; CDN defaults overridden, same-origin enforced |
| tesseract.js-core (Tesseract OCR + Leptonica, WASM) | 7.0.0 | Apache-2.0 (Tesseract), BSD-2-Clause-style (Leptonica) | OCR engine | LICENSE served at `/engines/tesseract/core/` |
| @tesseract.js-data/eng, fra, deu, spa, ita, por, nld (tessdata "best" int models) | 1.0.0 | MIT (packages), Apache-2.0 (models) | OCR language data | Fetched from our origin only for the chosen language |
| mammoth | 1.13.1 | BSD-2-Clause | DOCX → HTML | |
| jszip (prebuilt `dist/jszip.min.js`) | 3.10.2 | MIT OR GPL-3.0-or-later, **used under MIT** | Unzipping .docx (dependency of mammoth) | The prebuilt file includes pako (MIT AND Zlib), lie, immediate, setimmediate, readable-stream (MIT) |
| lop, option, dingbat-to-unicode | 0.4.2 / 0.2.4 / 1.0.2 | BSD-2-Clause | Dependencies of mammoth (parsing, Symbol/Wingdings → Unicode) | |
| underscore, base64-js, xmlbuilder, @xmldom/xmldom | 1.13.8 / 1.5.1 / 10.1.1 / 0.8.15 | MIT | Dependencies of mammoth (DOCX XML) | |
| turndown | 7.2.5 | MIT | HTML → Markdown | |
| @joplin/turndown-plugin-gfm | 1.0.71 | MIT | GFM tables/strikethrough for turndown | |
| marked | 18.4.0 | MIT | Markdown → HTML | |
| @mixmark-io/domino | 2.2.0 | BSD-2-Clause | Worker-safe HTML5 parser for HTML → Markdown | Pinned via root `overrides` (2.3.0 was published the day we installed) |
| pdfmake | 0.3.15 | MIT | Markdown → PDF layout | Pinned exactly |
| pdfkit, fontkit, linebreak, @noble/hashes, @noble/ciphers | 0.21.0 / 3.0.0 / 2.0.0 / 2.4.0 / 2.4.0 | MIT | pdfmake's PDF writer, font subsetting, line breaking, hashing | `linebreak` and `@noble/hashes` pinned to older releases via root `overrides` (newer ones were hours old) |
| @fontsource/source-serif-4, source-sans-3, source-code-pro | 5.3.0 | OFL-1.1 (fonts), MIT (packages) | Fonts embedded in Markdown → PDF output | WOFF files served from our origin, fetched per script |
| papaparse | 5.7.1 | MIT | CSV parsing/writing | |
| yaml | 2.9.1 | ISC | YAML | |
| fast-xml-parser | 5.12.1 | MIT | XML (data converters; PowerPoint slide XML in the PPTX engine, D23) | |
| fflate | 0.8.3 | MIT | Unzipping .pptx files (PowerPoint → Markdown / Text, D23) | Already in the lockfile (dependency of docx / unicode-trie); now also a direct dependency of `@univerter/engine-pptx` |
| fast-xml-builder, strnum, path-expression-matcher, @nodable/entities, anynum, is-unsafe, xml-naming | 1.3.2 / 2.5.1 / 1.6.2 / 3.1.0 / 1.0.1 / 2.0.3 / 0.3.1 | MIT | Dependencies of fast-xml-parser (XML writing, numbers, entities, names) | |
| xlsx (SheetJS CE) | 0.20.3 | Apache-2.0 | XLSX reading | From the official SheetJS CDN tarball (npm copy is stale), bundled from our origin |
| wasm-feature-detect | 1.10.1 | Apache-2.0 | Picks the SIMD/threads WASM builds (dependency of @jsquash/*) | |
| @jsquash/avif, webp, jpeg, png | 2.1 / 1.5 / 1.6 / 3.1 | Apache-2.0 | AVIF encode; "Smaller JPG" (MozJPEG); WASM decode/encode fallbacks (libwebp, libavif, png) | MozJPEG: libjpeg-turbo licences (IJG, BSD-3-Clause, zlib); other codecs BSD-style |
| libheif-js (libheif + libde265) | 1.23.5 | LGPL-3.0 | HEIC/HEIF decode | `libheif-bundle.mjs` ships unmodified as its own lazily loaded file (D11); LICENSE + README served at `/engines/image/libheif/` |
| gifuct-js | 2.1.2 | MIT | GIF frame decoding where `ImageDecoder` is missing | |
| js-binary-schema-parser | 2.0.3 | MIT | Dependency of gifuct-js | |
| mediabunny | 1.66.5 | MPL-2.0 | Audio/video demux/mux with WebCodecs | Used unmodified (D4/D11) |
| gifenc | 1.0.3 | MIT | GIF encoding (video → GIF) | |
| @mediabunny/mp3-encoder (LAME 3.100) | 1.66.5 | MPL-2.0 wrapper; **LAME: LGPL-2.0-or-later** | MP3 encoding | Unmodified LAME WASM in its own lazily loaded chunk/worker; licence texts and rebuild steps at `/engines/av/licenses/lame/`. MP3 encoding uses the [LAME MP3 Encoder](https://lame.sourceforge.io/). |
| @mediabunny/aac-encoder (FFmpeg AAC) | 1.66.5 | MPL-2.0 wrapper; **FFmpeg: LGPL-2.1-or-later** (built without GPL/nonfree parts) | AAC encoding where the browser has none (Firefox) | Unmodified, separate lazily loaded chunk; licence texts at `/engines/av/licenses/ffmpeg/` |
| @mediabunny/flac-encoder (libFLAC) | 1.66.5 | MPL-2.0 wrapper; libFLAC BSD-3-Clause (Xiph) | FLAC encoding | Separate lazily loaded chunk; licence at `/engines/av/licenses/libflac/` |
| GitHub mark (Primer Octicons `mark-github-16`) | upstream file, copied 2026-12-08 | MIT (© GitHub Inc.); the mark is GitHub's trademark | The header's "Univerter on GitHub" button and the /download page's GitHub button | `apps/web/src/lib/brand/github-mark.svg`, unmodified and inlined (no request); used only to link to GitHub |

Check a new dependency's licence before adding its row. `node apps/web/scripts/licences.mjs` lists every package whose code is in the build (from
sourcemaps of a throwaway build, plus `/engines/**` assets) and fails when one has no row here. Packages that ship
inside another package's prebuilt file are named in that row's notes (pdfmake → pdfkit/fontkit/…, jszip → pako/…).

## Development only (not shipped)

| Package | Licence |
|---|---|
| vite, @sveltejs/vite-plugin-svelte, @sveltejs/adapter-static, svelte-check | MIT |
| typescript | Apache-2.0 |
| vitest, @vitest/browser, @vitest/browser-playwright | MIT |
| @playwright/test, playwright | Apache-2.0 |
| docx (fixture generation for DOCX tests) | MIT |
| lighthouse (Lighthouse budget script, `apps/web/scripts/lighthouse.mjs`), chrome-launcher | Apache-2.0 |
| mediabunny, pdfjs-dist, fflate, papaparse, yaml, fast-xml-parser (also used by the e2e tests in Node to validate outputs) | as above |
| @napi-rs/canvas (installed with pdfjs-dist; decodes pictures in Node for the PPTX engine's tests, and `scripts/run-pptx.ts`, and draws the made-up text picture in `fixtures/pptx/public/src/build.mjs`) | MIT |
