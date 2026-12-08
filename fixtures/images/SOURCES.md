# Image fixtures

Everything in `public/` is **generated** by `make-fixtures.mjs` (no third-party photos, nothing private):

    node fixtures/images/make-fixtures.mjs

It uses Node for pixels, PNG, EXIF and GIF encoding, plus macOS `sips` (HEIC, HEICS, AVIF, BMP), `ffmpeg` (JPEG) and
`cwebp` (WebP) at dev time only. Pixels come from a seeded PRNG, so the files we encode ourselves are reproducible.
Licence: CC0 (public domain), like the rest of the test data we made.

The "photo" images are photo-like (gradients, soft blobs, grain) with solid 48 px **corner markers** so tests can check
orientation: top-left green, top-right blue, bottom-left red, bottom-right yellow (as displayed).

| File | What it is | Used to test |
|---|---|---|
| `photo.png` | 640×480 opaque RGB PNG | source for most conversions, quality and resize |
| `photo-exif-orientation6.jpg` | 800×600 stored, EXIF Orientation 6 (rotate 90° CW) + Make/Model/DateTime + **GPS** (48°51′24″N 2°21′E, synthetic) | displayed 600×800 with red top-left; EXIF kept/removed |
| `photo-exif-gps.jpg` | 640×480 upright JPEG with the same EXIF/GPS, Orientation 1 | metadata carry-over |
| `photo.webp` | lossy WebP (cwebp -q 80) | WebP decode |
| `transparent.png` | 256×256 RGBA: transparent background, red disc, 50% blue band, opaque green 32 px top-right | alpha, JPG background fill |
| `transparent.webp` | the same, lossy WebP with lossless alpha | WebP alpha |
| `photo.avif` | AVIF (sips, q60) | AVIF decode |
| `photo.heic` | HEIC (sips, q60) | HEIC via libheif |
| `photo-exif-orientation6.heic` | HEIC made from the orientation-6 JPEG: stored 800×600 + `irot` 270° CCW, EXIF + GPS item | HEIC orientation and EXIF carry-over |
| `photo.bmp` | 24-bit BMP | BMP in |
| `sequence-with-still.heic` | HEICS (sips): an image-sequence track **and** a still primary image | we convert the still |
| `sequence-only.heic` | the same with the `meta` box renamed to `free`: sequence only | `unsupported-input` |
| `animated.gif` | 64×48, 6 frames, global palette, loop. Frame 0 full gray (disposal 1); 8×8 squares: red (1, kept), green (2, restore to background → transparent), blue (3, restore previous), yellow with a transparent 4×4 corner (0), magenta (1) | frame count, compositing, every disposal method (`src/gif-expect.ts` lists the expected pixels) |
| `drawing.svg` | 200×100: red→blue gradient, green square, text | SVG scale/width/background |
| `hostile.svg` | `onload`, `<script>`, CSS `@import`, external `<image>`s, `<foreignObject><iframe>` | nothing runs or loads; still renders |
| `broken.svg` | malformed XML | readable error |
| `damaged-truncated.png` | `photo.png` cut at 40% | `corrupt-input` |
| `damaged.jpg` | a JPEG header followed by noise | `corrupt-input` |

Total ≈ 2.4 MB.

## Your own files

Drop any images in `fixtures/images/local/` (gitignored). The browser tests convert every raster file there to every
target (capped at 1600 px), split every GIF both ways, and render every SVG. A HEIC named `bench*.heic` there is also
timed by the benchmark (`VITE_IMAGE_BENCH=1 npx vitest run --project browser src/bench.browser.test.ts`).
