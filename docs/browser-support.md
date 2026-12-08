# Browser support: every converter × browser

Generated from real end-to-end runs: `apps/web/tests/converters.prod.spec.ts` converts each
`/convert/<slug>/` page's fixture with default options on the production build (served by `serve-build.mjs` with the
real `_headers`: strict worker CSP, COOP/COEP, gzip), downloads the result and validates it in Node (pixel size, codec,
container, duration, page count, parsing, golden files). Extra rows (`slug · variant`) feed inputs one fixture per
format never hits: iPhone HEVC, a rotated portrait clip, a silent video, and damaged or unusable files that must fail
with a clear reason.

**Browsers** (macOS 27, 2026-12-07): system **Chrome 158** (stands in for Edge, same engine); Playwright
**Firefox 159**; Playwright **WebKit 27.2** as the proxy for **Safari**. Real Safari can't be automated unless you
turn on *Develop → Allow Remote Automation* (then `safaridriver`); WebKit is close to Safari 26 on the same macOS but
not identical (codec availability in particular comes from the OS and can differ). Mobile layout is covered separately
(iPhone 15 on WebKit, Pixel 7 on Chrome: `apps/web/tests/app.mobile.spec.ts`).

**Legend:** ✅ pass = converted and the output validated · ✅ clear error = an unusable input failed on its row with a
specific readable reason (expected) · 🟡 clear unsupported = the browser can't do it and the row says so before
converting (listed in `KNOWN_UNSUPPORTED`) · ❌ = a real failure.

Regenerate: `cd apps/web && npx playwright test --project=prod-chrome --project=prod-firefox --project=prod-webkit converters pdf && node scripts/browser-matrix.mjs`

<!-- matrix:start -->

| Route (converter) | Chrome | Firefox | WebKit (Safari proxy) |
|---|---|---|---|
| `m4a-to-flac` (audio-to-flac) | ✅ pass · FLAC/flac 44100 Hz ×2, 3.02 s | ✅ pass · FLAC/flac 44100 Hz ×2, 3.02 s | ✅ pass · FLAC/flac 44100 Hz ×2, 3.02 s |
| `mp3-to-flac` (audio-to-flac) | ✅ pass · FLAC/flac 44100 Hz ×2, 3.01 s | ✅ pass · FLAC/flac 44100 Hz ×2, 3.01 s | ✅ pass · FLAC/flac 44100 Hz ×2, 3.01 s |
| `ogg-to-flac` (audio-to-flac) | ✅ pass · FLAC/flac 44100 Hz ×2, 3.02 s | ✅ pass · FLAC/flac 44100 Hz ×2, 3.02 s | ✅ pass · FLAC/flac 44100 Hz ×2, 3.02 s |
| `wav-to-flac` (audio-to-flac) | ✅ pass · FLAC/flac 44100 Hz ×2, 3.00 s | ✅ pass · FLAC/flac 44100 Hz ×2, 3.00 s | ✅ pass · FLAC/flac 44100 Hz ×2, 3.00 s |
| `flac-to-m4a` (audio-to-m4a) | ✅ pass · MP4/aac 44100 Hz ×2, 3.04 s | ✅ pass · MP4/aac 44100 Hz ×2, 3.02 s | ✅ pass · MP4/aac 44100 Hz ×2, 3.02 s |
| `mp3-to-m4a` (audio-to-m4a) | ✅ pass · MP4/aac 44100 Hz ×2, 3.04 s | ✅ pass · MP4/aac 44100 Hz ×2, 3.02 s | ✅ pass · MP4/aac 44100 Hz ×2, 3.02 s |
| `ogg-to-m4a` (audio-to-m4a) | ✅ pass · MP4/aac 44100 Hz ×2, 3.04 s | ✅ pass · MP4/aac 44100 Hz ×2, 3.02 s | ✅ pass · MP4/aac 44100 Hz ×2, 3.04 s |
| `wav-to-m4a` (audio-to-m4a) | ✅ pass · MP4/aac 44100 Hz ×2, 3.04 s | ✅ pass · MP4/aac 44100 Hz ×2, 3.02 s | ✅ pass · MP4/aac 44100 Hz ×2, 3.02 s |
| `flac-to-mp3` (audio-to-mp3) | ✅ pass · MP3/mp3 44100 Hz ×2, 3.01 s | ✅ pass · MP3/mp3 44100 Hz ×2, 3.01 s | ✅ pass · MP3/mp3 44100 Hz ×2, 3.01 s |
| `flac-to-mp3 · damaged` (audio-to-mp3) | ✅ clear error: This file looks damaged or incomplete. | ✅ clear error: This file looks damaged or incomplete. | ✅ clear error: This file looks damaged or incomplete. |
| `m4a-to-mp3` (audio-to-mp3) | ✅ pass · MP3/mp3 44100 Hz ×2, 3.03 s | ✅ pass · MP3/mp3 44100 Hz ×2, 3.03 s | ✅ pass · MP3/mp3 44100 Hz ×2, 3.03 s |
| `ogg-to-mp3` (audio-to-mp3) | ✅ pass · MP3/mp3 44100 Hz ×2, 3.03 s | ✅ pass · MP3/mp3 44100 Hz ×2, 3.03 s | ✅ pass · MP3/mp3 44100 Hz ×2, 3.03 s |
| `wav-to-mp3` (audio-to-mp3) | ✅ pass · MP3/mp3 44100 Hz ×2, 3.01 s | ✅ pass · MP3/mp3 44100 Hz ×2, 3.01 s | ✅ pass · MP3/mp3 44100 Hz ×2, 3.01 s |
| `flac-to-ogg` (audio-to-ogg) | ✅ pass · Ogg/opus 48000 Hz ×2, 3.01 s | ✅ pass · Ogg/opus 48000 Hz ×2, 3.01 s | ✅ pass · Ogg/opus 48000 Hz ×2, 3.01 s |
| `m4a-to-ogg` (audio-to-ogg) | ✅ pass · Ogg/opus 48000 Hz ×2, 3.03 s | ✅ pass · Ogg/opus 48000 Hz ×2, 3.03 s | ✅ pass · Ogg/opus 48000 Hz ×2, 3.03 s |
| `mp3-to-ogg` (audio-to-ogg) | ✅ pass · Ogg/opus 48000 Hz ×2, 3.01 s | ✅ pass · Ogg/opus 48000 Hz ×2, 3.01 s | ✅ pass · Ogg/opus 48000 Hz ×2, 3.01 s |
| `wav-to-ogg` (audio-to-ogg) | ✅ pass · Ogg/opus 48000 Hz ×2, 3.01 s | ✅ pass · Ogg/opus 48000 Hz ×2, 3.01 s | ✅ pass · Ogg/opus 48000 Hz ×2, 3.01 s |
| `flac-to-wav` (audio-to-wav) | ✅ pass · WAVE/pcm-s16 44100 Hz ×2, 3.00 s | ✅ pass · WAVE/pcm-s16 44100 Hz ×2, 3.00 s | ✅ pass · WAVE/pcm-s16 44100 Hz ×2, 3.00 s |
| `m4a-to-wav` (audio-to-wav) | ✅ pass · WAVE/pcm-s16 44100 Hz ×2, 3.02 s | ✅ pass · WAVE/pcm-s16 44100 Hz ×2, 3.02 s | ✅ pass · WAVE/pcm-s16 44100 Hz ×2, 3.02 s |
| `mp3-to-wav` (audio-to-wav) | ✅ pass · WAVE/pcm-s16 44100 Hz ×2, 3.01 s | ✅ pass · WAVE/pcm-s16 44100 Hz ×2, 3.01 s | ✅ pass · WAVE/pcm-s16 44100 Hz ×2, 3.01 s |
| `ogg-to-wav` (audio-to-wav) | ✅ pass · WAVE/pcm-s16 44100 Hz ×2, 3.02 s | ✅ pass · WAVE/pcm-s16 44100 Hz ×2, 3.02 s | ✅ pass · WAVE/pcm-s16 44100 Hz ×2, 3.02 s |
| `json-to-csv` (data-to-csv) | ✅ pass · matches golden output, parses | ✅ pass · matches golden output, parses | ✅ pass · matches golden output, parses |
| `json-to-csv · invalid JSON` (data-to-csv) | ✅ clear error: This JSON file has a syntax error on line 4. | ✅ clear error: This JSON file has a syntax error on line 4. | ✅ clear error: This JSON file has a syntax error. |
| `xlsx-to-csv` (data-to-csv) | ✅ pass · matches golden output, parses | ✅ pass · matches golden output, parses | ✅ pass · matches golden output, parses |
| `xml-to-csv` (data-to-csv) | ✅ pass · matches golden output, parses | ✅ pass · matches golden output, parses | ✅ pass · matches golden output, parses |
| `yaml-to-csv` (data-to-csv) | ✅ pass · parses as csv, values kept | ✅ pass · parses as csv, values kept | ✅ pass · parses as csv, values kept |
| `csv-to-json` (data-to-json) | ✅ pass · matches golden output, parses | ✅ pass · matches golden output, parses | ✅ pass · matches golden output, parses |
| `xlsx-to-json` (data-to-json) | ✅ pass · matches golden output, parses | ✅ pass · matches golden output, parses | ✅ pass · matches golden output, parses |
| `xml-to-json` (data-to-json) | ✅ pass · matches golden output, parses | ✅ pass · matches golden output, parses | ✅ pass · matches golden output, parses |
| `yaml-to-json` (data-to-json) | ✅ pass · matches golden output, parses | ✅ pass · matches golden output, parses | ✅ pass · matches golden output, parses |
| `csv-to-xml` (data-to-xml) | ✅ pass · matches golden output, parses | ✅ pass · matches golden output, parses | ✅ pass · matches golden output, parses |
| `json-to-xml` (data-to-xml) | ✅ pass · matches golden output, parses | ✅ pass · matches golden output, parses | ✅ pass · matches golden output, parses |
| `yaml-to-xml` (data-to-xml) | ✅ pass · parses as xml, values kept | ✅ pass · parses as xml, values kept | ✅ pass · parses as xml, values kept |
| `csv-to-yaml` (data-to-yaml) | ✅ pass · matches golden output, parses | ✅ pass · matches golden output, parses | ✅ pass · matches golden output, parses |
| `json-to-yaml` (data-to-yaml) | ✅ pass · matches golden output, parses | ✅ pass · matches golden output, parses | ✅ pass · matches golden output, parses |
| `xml-to-yaml` (data-to-yaml) | ✅ pass · parses as yaml, values kept | ✅ pass · parses as yaml, values kept | ✅ pass · parses as yaml, values kept |
| `docx-to-markdown` (docx-to-md) | ✅ pass · matches golden output | ✅ pass · matches golden output | ✅ pass · matches golden output |
| `gif-to-png` (gif-to-png) | ✅ pass · 6 PNG frames, 64×48 | ✅ pass · 6 PNG frames, 64×48 | ✅ pass · 6 PNG frames, 64×48 |
| `html-to-markdown` (html-to-md) | ✅ pass · matches golden output | ✅ pass · matches golden output | ✅ pass · matches golden output |
| `bmp-to-avif` (image-to-avif) | ✅ pass · avif 640×480 | ✅ pass · avif 640×480 | ✅ pass · avif 640×480 |
| `heic-to-avif` (image-to-avif) | ✅ pass · avif 640×480 | ✅ pass · avif 640×480 | ✅ pass · avif 640×480 |
| `jpg-to-avif` (image-to-avif) | ✅ pass · avif 640×480 | ✅ pass · avif 640×480 | ✅ pass · avif 640×480 |
| `png-to-avif` (image-to-avif) | ✅ pass · avif 640×480 | ✅ pass · avif 640×480 | ✅ pass · avif 640×480 |
| `webp-to-avif` (image-to-avif) | ✅ pass · avif 640×480 | ✅ pass · avif 640×480 | ✅ pass · avif 640×480 |
| `avif-to-jpg` (image-to-jpg) | ✅ pass · jpg 640×480 | ✅ pass · jpg 640×480 | ✅ pass · jpg 640×480 |
| `bmp-to-jpg` (image-to-jpg) | ✅ pass · jpg 640×480 | ✅ pass · jpg 640×480 | ✅ pass · jpg 640×480 |
| `heic-to-jpg` (image-to-jpg) | ✅ pass · jpg 640×480 | ✅ pass · jpg 640×480 | ✅ pass · jpg 640×480 |
| `png-to-jpg` (image-to-jpg) | ✅ pass · jpg 640×480 | ✅ pass · jpg 640×480 | ✅ pass · jpg 640×480 |
| `png-to-jpg · damaged (truncated)` (image-to-jpg) | ✅ clear error: This PNG file looks damaged and can't be read. | ✅ clear error: This PNG file looks damaged and can't be read. | ✅ clear error: This PNG file looks damaged and can't be read. |
| `webp-to-jpg` (image-to-jpg) | ✅ pass · jpg 640×480 | ✅ pass · jpg 640×480 | ✅ pass · jpg 640×480 |
| `avif-to-png` (image-to-png) | ✅ pass · png 640×480 | ✅ pass · png 640×480 | ✅ pass · png 640×480 |
| `bmp-to-png` (image-to-png) | ✅ pass · png 640×480 | ✅ pass · png 640×480 | ✅ pass · png 640×480 |
| `heic-to-png` (image-to-png) | ✅ pass · png 640×480 | ✅ pass · png 640×480 | ✅ pass · png 640×480 |
| `jpg-to-png` (image-to-png) | ✅ pass · png 640×480 | ✅ pass · png 640×480 | ✅ pass · png 640×480 |
| `jpg-to-png · damaged (noise)` (image-to-png) | ✅ clear error: This JPEG file looks damaged and can't be read. | ✅ clear error: This JPEG file looks damaged and can't be read. | ✅ clear error: This JPEG file looks damaged and can't be read. |
| `webp-to-png` (image-to-png) | ✅ pass · png 640×480 | ✅ pass · png 640×480 | ✅ pass · png 640×480 |
| `avif-to-webp` (image-to-webp) | ✅ pass · webp 640×480 | ✅ pass · webp 640×480 | ✅ pass · webp 640×480 |
| `bmp-to-webp` (image-to-webp) | ✅ pass · webp 640×480 | ✅ pass · webp 640×480 | ✅ pass · webp 640×480 |
| `heic-to-webp` (image-to-webp) | ✅ pass · webp 640×480 | ✅ pass · webp 640×480 | ✅ pass · webp 640×480 |
| `jpg-to-webp` (image-to-webp) | ✅ pass · webp 640×480 | ✅ pass · webp 640×480 | ✅ pass · webp 640×480 |
| `png-to-webp` (image-to-webp) | ✅ pass · webp 640×480 | ✅ pass · webp 640×480 | ✅ pass · webp 640×480 |
| `markdown-to-html` (md-to-html) | ✅ pass · matches golden output | ✅ pass · matches golden output | ✅ pass · matches golden output |
| `markdown-to-pdf` (md-to-pdf) | ✅ pass · PDF 2 page(s), A4, text extractable | ✅ pass · PDF 2 page(s), A4, text extractable | ✅ pass · PDF 2 page(s), A4, text extractable |
| `pdf-to-jpg` (pdf-to-jpg) | ✅ pass · 3 pages, 1275×1650 | ✅ pass · 3 pages, 1275×1650 | ✅ pass · 3 pages, 1275×1650 |
| `pdf-to-jpg · not really a PDF` (pdf-to-jpg) | ✅ clear error: This PDF looks damaged or incomplete. | ✅ clear error: This PDF looks damaged or incomplete. | ✅ clear error: This PDF looks damaged or incomplete. |
| `pdf-to-markdown` (pdf-to-md) | ✅ pass · matches golden output | ✅ pass · matches golden output | ✅ pass · matches golden output |
| `pdf-to-markdown · not really a PDF` (pdf-to-md) | ✅ clear error: This file looks damaged or incomplete. | ✅ clear error: This file looks damaged or incomplete. | ✅ clear error: This file looks damaged or incomplete. |
| `pdf-to-markdown · password-protected` (pdf-to-md) | ✅ clear error: This file is password-protected. | ✅ clear error: This file is password-protected. | ✅ clear error: This file is password-protected. |
| `pdf-to-markdown · truncated` (pdf-to-md) | ✅ clear error: This file looks damaged or incomplete. | ✅ clear error: This file looks damaged or incomplete. | ✅ clear error: This file looks damaged or incomplete. |
| `pdf-to-png` (pdf-to-png) | ✅ pass · 3 pages, 1275×1650 | ✅ pass · 3 pages, 1275×1650 | ✅ pass · 3 pages, 1275×1650 |
| `pdf-to-png · password-protected` (pdf-to-png) | ✅ clear error: This PDF is password-protected. | ✅ clear error: This PDF is password-protected. | ✅ clear error: This PDF is password-protected. |
| `pdf-to-txt` (pdf-to-txt) | ✅ pass · matches the engine (Node) byte for byte | ✅ pass · matches the engine (Node) byte for byte | ✅ pass · matches the engine (Node) byte for byte |
| `pdf-to-txt · password-protected` (pdf-to-txt) | ✅ clear error: This file is password-protected. | ✅ clear error: This file is password-protected. | ✅ clear error: This file is password-protected. |
| `svg-to-png` (svg-to-png) | ✅ pass · png 400×200 | ✅ pass · png 400×200 | ✅ pass · png 400×200 |
| `mov-to-gif` (video-to-gif) | ✅ pass · GIF 480×270, 36 frames | ✅ pass · GIF 480×270, 36 frames | ✅ pass · GIF 480×270, 36 frames |
| `mp4-to-gif` (video-to-gif) | ✅ pass · GIF 480×270, 36 frames | ✅ pass · GIF 480×270, 36 frames | ✅ pass · GIF 480×270, 36 frames |
| `webm-to-gif` (video-to-gif) | ✅ pass · GIF 480×270, 24 frames | ✅ pass · GIF 480×270, 24 frames | ✅ pass · GIF 480×270, 24 frames |
| `mov-to-mp3` (video-to-mp3) | ✅ pass · MP3 3.03 s | ✅ pass · MP3 3.03 s | ✅ pass · MP3 3.03 s |
| `mp4-to-mp3` (video-to-mp3) | ✅ pass · MP3 3.02 s | ✅ pass · MP3 3.02 s | ✅ pass · MP3 3.02 s |
| `mp4-to-mp3 · video without sound` (video-to-mp3) | ✅ clear error: unsupported: Can't convert this kind of file This video has no sound. | ✅ clear error: unsupported: Can't convert this kind of file This video has no sound. | ✅ clear error: unsupported: Can't convert this kind of file This video has no sound. |
| `webm-to-mp3` (video-to-mp3) | ✅ pass · MP3 2.02 s | ✅ pass · MP3 2.02 s | ✅ pass · MP3 2.02 s |
| `mov-to-mp4` (video-to-mp4) | ✅ pass · MP4 avc+aac 640×360, 3.00 s | ✅ pass · MP4 avc+aac 640×360, 3.00 s | ✅ pass · MP4 avc+aac 640×360, 3.00 s |
| `mov-to-mp4 · HEVC iPhone video` (video-to-mp4) | ✅ pass · MP4 avc+aac 1280×720, 2.00 s | 🟡 clear unsupported: This browser can't decode HEVC video (common in iPhone MOV files). Try Safari, or Chrome/Edge on a device with HEVC support. | ✅ pass · MP4 avc+aac 1280×720, 2.00 s |
| `webm-to-mp4` (video-to-mp4) | ✅ pass · MP4 avc+aac 640×360, 2.05 s | ✅ pass · MP4 avc+aac 640×360, 2.03 s | ✅ pass · MP4 avc+aac 640×360, 2.03 s |
| `mov-to-webm` (video-to-webm) | ✅ pass · WebM vp9+opus 640×360, 3.03 s | ✅ pass · WebM vp9+opus 640×360, 3.03 s | ✅ pass · WebM vp9+opus 640×360, 3.03 s |
| `mov-to-webm · portrait (90° rotation)` (video-to-webm) | ✅ pass · WebM vp9+opus 360×640, 2.01 s | ✅ pass · WebM vp9+opus 360×640, 2.01 s | ✅ pass · WebM vp9+opus 360×640, 2.01 s |
| `mp4-to-webm` (video-to-webm) | ✅ pass · WebM vp9+opus 640×360, 3.01 s | ✅ pass · WebM vp9+opus 640×360, 3.01 s | ✅ pass · WebM vp9+opus 640×360, 3.01 s |
| `mp4-to-webm · damaged` (video-to-webm) | ✅ clear error: This file looks damaged or incomplete. | ✅ clear error: This file looks damaged or incomplete. | ✅ clear error: This file looks damaged or incomplete. |

**Totals:** Chrome: 76 pass, 12 clear-error · Firefox: 75 pass, 12 clear-error, 1 unsupported · WebKit (Safari proxy): 76 pass, 12 clear-error

<!-- matrix:end -->

## PDF → Markdown / Text: every public fixture × mode

From `apps/web/tests/pdf.prod.spec.ts`: each of the 23 public PDFs (`fixtures/pdf/public/`) goes through the app in one
batch per mode, and the downloaded result is compared **byte for byte with the engine's own output in Node** (same
`convertPdf` code, `apps/web/tests/lib/pdf-node.ts`) and with the fixture's `.expected.md`. ✅ exact = equals the ground
truth · ✅ = engine = equals the engine's output (no ground truth for that mode) · 🟠 = engine, ≠ truth = the app is
right but the engine's output differs from the ground truth (engine gap, see docs/pdf-md-engine.md) · ❌ = the app differs
from the engine. The pictures-of-text fixtures' ground truth is the OCR output, so they are judged in the OCR column.
One cell covers all three browsers when they agree.

<!-- pdf-matrix:start -->

| Fixture | Markdown, defaults (OCR Ask) | Markdown, OCR Always | Text, defaults | Markdown, Include images |
|---|---|---|---|---|
| `code-blocks` | 🟠 = engine, ≠ truth | 🟠 = engine, ≠ truth | ✅ = engine | ✅ = engine (0 image(s)) |
| `comparison-slides` | ✅ exact | ✅ exact | ✅ = engine | ✅ = engine (0 image(s)) |
| `comparison-slides-untagged` | ✅ exact | ✅ exact | ✅ = engine | ✅ = engine (0 image(s)) |
| `credit-lines` | ✅ exact | ✅ exact | ✅ = engine | ✅ = engine (4 image(s)) |
| `empty (0 bytes)` | ✅ clear error (Failed This file is empty.) | – | – | – |
| `english-with-french` | ✅ exact | ✅ exact | ✅ = engine | ✅ = engine (0 image(s)) |
| `footnotes` | ✅ exact | ✅ exact | ✅ = engine | ✅ = engine (0 image(s)) |
| `french-typography` | ✅ exact | ✅ exact | ✅ = engine | ✅ = engine (0 image(s)) |
| `hyphenation` | ✅ exact | ✅ exact | ✅ = engine | ✅ = engine (0 image(s)) |
| `inline-styles` | 🟠 = engine, ≠ truth | 🟠 = engine, ≠ truth | ✅ = engine | ✅ = engine (0 image(s)) |
| `nist-cybersecurity-framework-v1.1` | ✅ = engine | ✅ = engine | ✅ = engine | ✅ = engine (3 image(s), 1 as JPEG) |
| `ocr-overlap` | ✅ = engine | ✅ exact | ✅ = engine | ✅ = engine (2 image(s)) |
| `running-header-footer` | ✅ exact | ✅ exact | ✅ = engine | ✅ = engine (0 image(s)) |
| `scanned-page` | ✅ = engine | ✅ exact | ✅ = engine | ✅ = engine (0 image(s)) |
| `side-by-side` | ✅ exact | ✅ exact | ✅ = engine | ✅ = engine (0 image(s)) |
| `side-by-side-untagged` | ✅ exact | ✅ exact | ✅ = engine | ✅ = engine (0 image(s)) |
| `slide-screenshot` | ✅ = engine | ✅ exact | ✅ = engine | ✅ = engine (2 image(s)) |
| `table-and-lists` | 🟠 = engine, ≠ truth | 🟠 = engine, ≠ truth | ✅ = engine | ✅ = engine (0 image(s)) |
| `table-dense` | ✅ exact | ✅ exact | ✅ = engine | ✅ = engine (1 image(s)) |
| `table-screenshot` | ✅ = engine | ✅ exact | ✅ = engine | ✅ = engine (1 image(s)) |
| `table-shapes` | ✅ exact | ✅ exact | ✅ = engine | ✅ = engine (0 image(s)) |
| `table-shapes-untagged` | ✅ exact | ✅ exact | ✅ = engine | ✅ = engine (0 image(s)) |
| `two-columns` | 🟠 = engine, ≠ truth | 🟠 = engine, ≠ truth | ✅ = engine | ✅ = engine (0 image(s)) |
| `two-columns-positioned` | ✅ exact | ✅ exact | ✅ = engine | ✅ = engine (0 image(s)) |

| Other PDF checks | Result (Chrome / Firefox / WebKit) |
|---|---|
| `1000-page PDF`: cancel | ✅ clear error (cancelled; next file converted; retry starts again) |
| `running-header-footer`: pages 9-12 | ✅ clear error (Failed The page range "9-12" has no pages in this 3-page PDF.) |
| `running-header-footer`: commonmark + page breaks | ✅ = engine |
| `running-header-footer`: pages 2-3 | ✅ = engine |
| `scanned-page`: OCR offline | ✅ exact |
| `slide-screenshot`: ask → one-click OCR | ✅ exact |
| `unread-equation`: md-images (rendered region) | ✅ valid (rendered 168×212 PNG) |
| `vector-chart`: md-images (rendered region) | ✅ valid (rendered 912×614 PNG) |

<!-- pdf-matrix:end -->

## What differs between browsers

- **HEVC (iPhone) video in Firefox:** not decodable (no HEVC decoder in Firefox). The row says *"This browser can't
  decode HEVC video (common in iPhone MOV files). Try Safari, or Chrome/Edge on a device with HEVC support."* before
  converting. A future LGPL ffmpeg fallback could cover it (docs/av-support-matrix.md).
- **Truncated PNGs:** Chrome's decoder rejects them; Firefox and WebKit decoded the part that was there and filled the
  rest, so the conversion "succeeded" with a partial image. Fixed: the image engine now checks the PNG chunk chain
  reaches `IEND` before decoding, so all three say *"This PNG file looks damaged and can't be read."*
- **Firefox downloads of WebP / AVIF / SVG / XML results:** Firefox treats these as "viewable internally": clicking a
  row's Download saves the file and then also opens it in a new tab. The file is saved correctly; the extra tab is
  Firefox's default and can be changed in Firefox's settings (Applications). Zips (Download all) are unaffected. The
  e2e Firefox project turns this off (`browser.download.viewableInternally.enabledTypes`) because Playwright doesn't
  report such downloads.
- **Speed:** WebM (VP9) encoding is much slower in Firefox (software VP9); see docs/av-support-matrix.md for timings.
  Everything else is within ~2× across browsers on the fixtures.

## Offline (service worker) by browser

`apps/web/tests/offline.prod.spec.ts`, real offline (its own server is stopped and the context is offline):

| | Chrome | Firefox | WebKit |
|---|---|---|---|
| Pages and navigation offline after the first visit | ✅ | ✅ | ✅ (after the CSS precache fix) |
| A converter never used online, offline | clear "couldn't be loaded… connect once" | same | same |
| Each probe converter after one online use (MD→PDF, PDF→PNG, DOCX→MD, HEIC→JPG, PNG→AVIF, WAV→MP3, MP4→WebM, XLSX→CSV) | ✅ all 8 | ✅ all 8 | ✅ all 8 |
