#!/usr/bin/env bash
set -euo pipefail
# Regenerates fixtures/audio/public (dev-time only: ffmpeg's licence doesn't affect the app; nothing here ships).
cd "$(dirname "$0")/public"
Q=(-hide_banner -loglevel error -y)
SRC=(-f lavfi -i "sine=frequency=440:sample_rate=44100:duration=3" -f lavfi -i "sine=frequency=660:sample_rate=44100:duration=3" -filter_complex "[0][1]amerge=inputs=2[a]" -map "[a]")
ffmpeg "${Q[@]}" "${SRC[@]}" -c:a libmp3lame -b:a 128k tone-stereo-44k.mp3
ffmpeg "${Q[@]}" "${SRC[@]}" -c:a pcm_s16le tone-stereo-44k.wav
ffmpeg "${Q[@]}" "${SRC[@]}" -ar 48000 -c:a libopus -b:a 96k tone-stereo-48k-opus.ogg
ffmpeg "${Q[@]}" "${SRC[@]}" -c:a vorbis -strict -2 tone-stereo-44k-vorbis.ogg
ffmpeg "${Q[@]}" "${SRC[@]}" -c:a flac tone-stereo-44k.flac
ffmpeg "${Q[@]}" "${SRC[@]}" -c:a aac -b:a 128k tone-stereo-44k-aac.m4a
ffmpeg "${Q[@]}" -f lavfi -i "sine=frequency=300:sample_rate=22050:duration=3" -c:a libmp3lame -b:a 64k tone-mono-22k.mp3
T=$(mktemp -d)
ffmpeg "${Q[@]}" -f lavfi -i "sine=frequency=500:sample_rate=48000:duration=3" -c:a pcm_s16le "$T/src.wav"
afconvert -f m4af -d aac -b 96000 "$T/src.wav" tone-mono-48k-afconvert.m4a
rm -rf "$T"
head -c 6000 tone-stereo-44k.flac > damaged-truncated.flac
