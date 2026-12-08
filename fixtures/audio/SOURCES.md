# Audio fixtures

All files in `public/` were generated on 2026-12-06 by [`generate.sh`](generate.sh) from synthetic tones (FFmpeg's
`sine` source; no recordings, no third-party material). Regenerate with `fixtures/audio/generate.sh` (needs `ffmpeg`
and macOS `afconvert`; dev-time only).

| File | Content | Made with |
|---|---|---|
| `tone-stereo-44k.mp3` | 3 s, 44.1 kHz stereo, MP3 128 kbps | ffmpeg + libmp3lame |
| `tone-mono-22k.mp3` | 3 s, 22.05 kHz mono, MP3 64 kbps | ffmpeg + libmp3lame |
| `tone-stereo-44k.wav` | 3 s, 44.1 kHz stereo, PCM s16 | ffmpeg |
| `tone-stereo-48k-opus.ogg` | 3 s, 48 kHz stereo, Opus 96 kbps in Ogg | ffmpeg + libopus |
| `tone-stereo-44k-vorbis.ogg` | 3 s, 44.1 kHz stereo, Vorbis in Ogg | ffmpeg (native vorbis encoder) |
| `tone-stereo-44k.flac` | 3 s, 44.1 kHz stereo, FLAC | ffmpeg |
| `tone-stereo-44k-aac.m4a` | 3 s, 44.1 kHz stereo, AAC-LC 128 kbps in MP4 | ffmpeg (native aac) |
| `tone-mono-48k-afconvert.m4a` | 3 s, 48 kHz mono, AAC 96 kbps | macOS `afconvert` (Apple's encoder) |
| `damaged-truncated.flac` | the first 6000 bytes of `tone-stereo-44k.flac` | `head -c` |

Your own files: drop them in `fixtures/audio/local/` (gitignored). The browser tests convert them to every target too.
