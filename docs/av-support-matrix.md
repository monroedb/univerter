# Audio/video browser support matrix

Lives with the audio/video engine (`packages/engines/av`). Strategy: [D4](DECISIONS.md) — WebCodecs + Mediabunny
first, WASM encoders where browsers have none, no stock ffmpeg.wasm (GPL), never MediaRecorder.

**How to read it.** Every conversion is *demux (Mediabunny) → decode → encode → mux (Mediabunny)*. A conversion works
when its input row and its output row both work in that browser. Same-codec streams are copied without decoding
(e.g. H.264 MOV → MP4 at the original size), so they work even where that codec can't be decoded.

- *tested*: run by `npm test -w @univerter/engine-av` (browser project) on macOS 27, 2026-12-06, in Chrome 158
  (system Chrome, headless), Playwright Firefox 159 and Playwright WebKit 27.2 (`AV_BROWSER=firefox|webkit`).
  Playwright WebKit is close to Safari 26 on the same macOS but not identical. Edge uses Chromium's WebCodecs and
  was not run separately.
- *from documentation*: platform behaviour we know of but could not run here (Windows, Linux, older versions).
- The engine checks every file before converting (`Engine.probe`, using `isConfigSupported` for the exact decoder and
  encoder configs). When a cell says unsupported, the UI shows the plain reason instead of failing, and `convert`
  throws `unsupported-browser` with the same sentence.
- Every browser needs WebCodecs (from documentation: Chrome/Edge 94+, Firefox 130+ desktop; Safari has had video
  WebCodecs since 16.4 and audio WebCodecs only in recent versions). Without it, `available()` reports the
  converter as unsupported with a plain reason.

<!-- matrix:start -->
### Inputs (decoding)

| Format | Codecs | Chrome / Edge | Firefox | Safari |
|---|---|---|---|---|
| MP3 | MP3 | Native WebCodecs · *tested* | Native WebCodecs · *tested* | Native WebCodecs · *tested* |
| WAV | PCM 8/16/24/32-bit, float | Mediabunny (JS) · *tested*<br>PCM is read by Mediabunny itself, no decoder needed | Mediabunny (JS) · *tested*<br>PCM is read by Mediabunny itself, no decoder needed | Mediabunny (JS) · *tested*<br>PCM is read by Mediabunny itself, no decoder needed |
| OGG | Opus | Native WebCodecs · *tested* | Native WebCodecs · *tested* | Native WebCodecs · *tested* |
| OGG | Vorbis | Native WebCodecs · *tested* | Native WebCodecs · *tested* | Native WebCodecs · *tested* |
| FLAC | FLAC | Native WebCodecs · *tested* | Native WebCodecs · *tested* | Native WebCodecs · *tested* |
| M4A | AAC | Native WebCodecs · *tested* | Native WebCodecs · *tested* | Native WebCodecs · *tested* |
| MP4 | H.264 + AAC | Native WebCodecs · *tested*<br>Chromium builds without proprietary codecs (some Linux distros) lack H.264/AAC (docs) | Native WebCodecs · *tested* | Native WebCodecs · *tested* |
| WebM | VP9 + Opus | Native WebCodecs · *tested* | Native WebCodecs · *tested* | Native WebCodecs · *tested* |
| WebM | VP8 + Vorbis | Native WebCodecs · *tested* | Native WebCodecs · *tested* | Native WebCodecs · *tested* |
| MOV | H.264 + AAC | Native WebCodecs · *tested* | Native WebCodecs · *tested* | Native WebCodecs · *tested* |
| MOV | HEVC + AAC (iPhone) | Native WebCodecs · *tested*<br>Tested on macOS. Needs hardware HEVC decode: Windows also needs a supported GPU, Linux usually has none (docs) | **Unsupported** · *tested*<br>“This browser can’t decode HEVC video (common in iPhone MOV files).” Future LGPL ffmpeg fallback | Native WebCodecs · *tested* |
| Any video | rotation flag (portrait phone video) | Mediabunny (JS) · *tested*<br>Rotation honoured: portrait stays portrait in MP4, WebM and GIF | Mediabunny (JS) · *tested*<br>Rotation honoured: portrait stays portrait in MP4, WebM and GIF | Mediabunny (JS) · *tested*<br>Rotation honoured: portrait stays portrait in MP4, WebM and GIF |

### Outputs (encoding)

| Format | Codecs | Chrome / Edge | Firefox | Safari |
|---|---|---|---|---|
| MP3 | MP3 | WASM encoder · *tested*<br>LAME 3.100 (LGPL) via @mediabunny/mp3-encoder; no browser encodes MP3 | WASM encoder · *tested*<br>LAME 3.100 (LGPL) via @mediabunny/mp3-encoder; no browser encodes MP3 | WASM encoder · *tested*<br>LAME 3.100 (LGPL) via @mediabunny/mp3-encoder; no browser encodes MP3 |
| WAV | PCM 16/24-bit, 32-bit float | Mediabunny (JS) · *tested*<br>Mediabunny’s PCM writer | Mediabunny (JS) · *tested*<br>Mediabunny’s PCM writer | Mediabunny (JS) · *tested*<br>Mediabunny’s PCM writer |
| OGG | Opus (48 kHz) | Native WebCodecs · *tested* | Native WebCodecs · *tested* | Native WebCodecs · *tested* |
| FLAC | FLAC | WASM encoder · *tested*<br>libFLAC (BSD) via @mediabunny/flac-encoder; no browser has a FLAC AudioEncoder | WASM encoder · *tested*<br>libFLAC (BSD) via @mediabunny/flac-encoder; no browser has a FLAC AudioEncoder | WASM encoder · *tested*<br>libFLAC (BSD) via @mediabunny/flac-encoder; no browser has a FLAC AudioEncoder |
| M4A | AAC | Native WebCodecs · *tested*<br>Tested on macOS (also Windows, docs). Linux Chromium has no AAC encoder: falls back to the WASM encoder (docs) | WASM encoder · *tested*<br>FFmpeg AAC encoder (LGPL, no GPL parts) via @mediabunny/aac-encoder | Native WebCodecs · *tested* |
| MP4 | H.264 + AAC | Native WebCodecs · *tested*<br>Linux needs OS/hardware H.264 encode support, else “can’t encode H.264 video” (docs). AAC as M4A | Native WebCodecs · *tested*<br>Tested on macOS (VideoToolbox). Linux needs the OpenH264 plugin or VA-API (docs). AAC via WASM | Native WebCodecs · *tested* |
| WebM | VP9 (VP8 if no VP9) + Opus | Native WebCodecs · *tested*<br>libvpx; 1 min of 1080p in ~7 s | Native WebCodecs · *tested*<br>Software VP9 is slow: 1 min of 1080p took ~190 s and overshot the bitrate ~2x | Native WebCodecs · *tested*<br>Playwright WebKit; Safari’s VP9 encoder availability may depend on macOS version (docs) |
| GIF | GIF89a, 256 colours per frame | gifenc (JS) · *tested*<br>Frames decoded by WebCodecs, quantised and encoded by gifenc (MIT) | gifenc (JS) · *tested*<br>Frames decoded by WebCodecs, quantised and encoded by gifenc (MIT) | gifenc (JS) · *tested*<br>Frames decoded by WebCodecs, quantised and encoded by gifenc (MIT) |
<!-- matrix:end -->

## Per converter

| Converter | Engine path | Notes |
|---|---|---|
| `audio-to-mp3` | decode WebCodecs → LAME (WASM) → Mediabunny MP3 | Sample rates outside LAME's set (e.g. 96 kHz) drop to the nearest LAME rate (48 kHz). |
| `audio-to-wav` | decode WebCodecs → Mediabunny PCM writer | 16/24-bit integer or 32-bit float. |
| `audio-to-ogg` | decode WebCodecs → Opus WebCodecs → Mediabunny Ogg | Always 48 kHz (Opus's native rate); no sample-rate option. |
| `audio-to-flac` | decode WebCodecs → libFLAC (WASM) → Mediabunny FLAC | No browser has a FLAC encoder in WebCodecs. |
| `audio-to-m4a` | decode WebCodecs → AAC (WebCodecs, or FFmpeg AAC WASM) → Mediabunny MP4 | Index written first (`fastStart`). |
| `video-to-mp4` | H.264 + AAC; copies H.264/AAC streams untouched when size and quality allow | “Small file” always re-encodes. |
| `video-to-webm` | VP9 (VP8 when VP9 encode is missing) + Opus | Firefox VP9 is slow (see table). |
| `video-to-gif` | decode WebCodecs → Mediabunny CanvasSink (scale + rotation) → gifenc | Per-frame 256-colour palette; frames at the chosen fps. |
| `video-to-mp3` | demux audio only → as `audio-to-mp3` | No audio track → “This video has no sound.” (`unsupported-input`). |

## Measured speed (1 min, 1080p30 H.264 + AAC, 46 MB, MacBook, 2026-12-06)

| Conversion | Chrome 158 | Firefox 159 | WebKit 27.2 |
|---|---|---|---|
| → WebM (VP9 + Opus, balanced) | 7.1 s | 189 s | 6.7 s |
| → MP4 720p (H.264 + AAC) | 5.3 s | 11.4 s | 25.3 s |
| → MP4 “small file” (re-encode at 1080p) | 6.7 s | 13.7 s | 6.7 s |
| → MP3 (extract audio) | 0.7 s | 1.2 s | 0.4 s |
| → GIF (10 s, 480 px, 12 fps) | 2.5 s | 3.0 s | 2.1 s |

## Known gaps (candidates for the future LGPL ffmpeg fallback)

- **HEVC/H.265 input** where the browser has no HEVC decoder: Firefox everywhere; Chrome/Edge without hardware HEVC
  (most Linux, some Windows machines). These are typical iPhone videos.
- **H.264 encode** on Linux Chromium/Firefox without OS or hardware support (an LGPL ffmpeg can't help: libx264 is GPL;
  the honest fallback is “convert to WebM instead”, which the error message suggests).
- **AAC encode** in Linux Chromium falls back to the bundled WASM AAC encoder; no gap.
- **Exotic audio** inside videos (AC-3/E-AC-3, DTS, TrueHD) is generally not decoded by browsers' WebCodecs (from
  documentation, not tested); with “Keep audio” on, the probe says so and suggests turning it off. Mediabunny has an
  AC-3 decoder extension we could evaluate before reaching for ffmpeg.
- **Slow VP9 in Firefox** (~0.3× real time at 1080p). Not a correctness gap; VP8 would be ~4× faster there.
