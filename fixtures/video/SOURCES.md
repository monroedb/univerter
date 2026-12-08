# Video fixtures

All files in `public/` were generated on 2026-12-06 by [`generate.sh`](generate.sh) from FFmpeg's synthetic
`testsrc2` pattern and `sine` tones (no recordings, no third-party material). Regenerate with
`fixtures/video/generate.sh` (needs `ffmpeg` with libx264, libvpx, libopus and VideoToolbox, i.e. macOS; dev-time
only).

| File | Content | Made with |
|---|---|---|
| `h264-aac-360p.mp4` | 3 s, 640×360, 30 fps, H.264 High + AAC stereo 48 kHz | ffmpeg + libx264 |
| `vp9-opus-360p.webm` | 2 s, 640×360, 25 fps, VP9 + Opus | ffmpeg + libvpx-vp9 + libopus |
| `vp8-vorbis-270p.webm` | 2 s, 480×270, 24 fps, VP8 + Vorbis 44.1 kHz | ffmpeg + libvpx + vorbis |
| `h264-aac-360p.mov` | 3 s, 640×360, 30 fps, H.264 + AAC 44.1 kHz, QuickTime | ffmpeg + h264_videotoolbox |
| `hevc-aac-720p-iphone-like.mov` | 2 s, 1280×720, 30 fps, HEVC (`hvc1`) + AAC, QuickTime, like an iPhone video | ffmpeg + hevc_videotoolbox |
| `no-audio-240p.mp4` | 2 s, 320×240, 15 fps, H.264, no audio track | ffmpeg + libx264 |
| `portrait-rotated-90.mov` | 2 s, coded 640×360 with a 90° display rotation (shows as 360×640) + AAC mono | ffmpeg `-display_rotation` |
| `damaged-truncated.mp4` | the first 40 000 bytes of `h264-aac-360p.mp4` (its `moov` index is missing) | `head -c` |

Your own files: drop them in `fixtures/video/local/` (gitignored). The browser tests convert them to every target
too. A file named `bench-*.mp4` there also runs `src/bench.browser.test.ts`, which prints timings.
