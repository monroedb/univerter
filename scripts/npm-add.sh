#!/usr/bin/env bash
# Add a dependency to one workspace (safe when several processes share one checkout).
# A mkdir-based lock serialises npm runs (concurrent installs corrupt package-lock.json); stale locks
# (older than 10 minutes) are broken automatically.
#
#   scripts/npm-add.sh <workspace> <package@exact-version> [more packages...] [-D]
#   e.g. scripts/npm-add.sh @univerter/engine-av @mediabunny/mp3-encoder@1.2.3
#
# Check the licence first (docs/DECISIONS.md D11): no GPL/AGPL; LGPL only as a separate replaceable file.
set -euo pipefail
cd "$(dirname "$0")/.."
ws="$1"; shift
LOCK="${TMPDIR:-/tmp}/univerter-npm.lock"
for i in $(seq 1 300); do
  if mkdir "$LOCK" 2>/dev/null; then break; fi
  if [ -n "$(find "$LOCK" -maxdepth 0 -mmin +10 2>/dev/null)" ]; then echo "breaking stale npm lock"; rmdir "$LOCK" || true; fi
  sleep 2
done
trap 'rmdir "$LOCK" 2>/dev/null || true' EXIT
npm install -w "$ws" "$@"
