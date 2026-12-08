#!/usr/bin/env bash
set -euo pipefail
# Regenerates fixtures/video/public (dev-time only: ffmpeg's licence doesn't affect the app; nothing here ships).
cd "$(dirname "$0")/public"
Q=(-hide_banner -loglevel error -y)
# H.264 + AAC, 640x360, 30 fps, 3 s
ffmpeg "${Q[@]}" -f lavfi -i "testsrc2=size=640x360:rate=30:duration=3" -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=3" \
  -c:v libx264 -preset veryfast -crf 30 -pix_fmt yuv420p -g 30 -c:a aac -b:a 96k -ac 2 -shortest h264-aac-360p.mp4
# VP9 + Opus WebM, 2 s
ffmpeg "${Q[@]}" -f lavfi -i "testsrc2=size=640x360:rate=25:duration=2" -f lavfi -i "sine=frequency=550:sample_rate=48000:duration=2" \
  -c:v libvpx-vp9 -b:v 300k -deadline realtime -cpu-used 8 -pix_fmt yuv420p -c:a libopus -b:a 64k -ac 2 -shortest vp9-opus-360p.webm
# VP8 + Vorbis WebM, 2 s
ffmpeg "${Q[@]}" -f lavfi -i "testsrc2=size=480x270:rate=24:duration=2" -f lavfi -i "sine=frequency=660:sample_rate=44100:duration=2" \
  -c:v libvpx -b:v 300k -deadline realtime -cpu-used 8 -c:a vorbis -strict -2 -ac 2 -shortest vp8-vorbis-270p.webm
# H.264 MOV (QuickTime) from VideoToolbox + AAC, 3 s
ffmpeg "${Q[@]}" -f lavfi -i "testsrc2=size=640x360:rate=30:duration=3" -f lavfi -i "sine=frequency=330:sample_rate=44100:duration=3" \
  -c:v h264_videotoolbox -b:v 600k -pix_fmt yuv420p -c:a aac -b:a 96k -ac 2 -shortest -f mov h264-aac-360p.mov
# HEVC MOV like an iPhone's (VideoToolbox HEVC, hvc1 tag, AAC), 2 s, 1280x720
ffmpeg "${Q[@]}" -f lavfi -i "testsrc2=size=1280x720:rate=30:duration=2" -f lavfi -i "sine=frequency=880:sample_rate=48000:duration=2" \
  -c:v hevc_videotoolbox -b:v 800k -tag:v hvc1 -pix_fmt yuv420p -c:a aac -b:a 96k -ac 2 -shortest -f mov hevc-aac-720p-iphone-like.mov
# Video without audio
ffmpeg "${Q[@]}" -f lavfi -i "testsrc2=size=320x240:rate=15:duration=2" -c:v libx264 -preset veryfast -crf 32 -pix_fmt yuv420p no-audio-240p.mp4
# Portrait: 640x360 coded, rotation flag 90° → displays as 360x640 (like a phone held upright)
T=$(mktemp -d)
ffmpeg "${Q[@]}" -f lavfi -i "testsrc2=size=640x360:rate=30:duration=2" -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=2" \
  -c:v libx264 -preset veryfast -crf 32 -pix_fmt yuv420p -c:a aac -b:a 64k -shortest "$T/land.mp4"
ffmpeg "${Q[@]}" -display_rotation:v:0 -90 -i "$T/land.mp4" -c copy -f mov portrait-rotated-90.mov
# Truncated: an MP4 whose moov box (at the end) is cut off
head -c 40000 h264-aac-360p.mp4 > damaged-truncated.mp4
rm -rf "$T"
