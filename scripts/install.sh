#!/bin/sh
# Installs the command castra on Linux or macOS (ADR 0010):
#   curl -fsSL https://github.com/hieplam/castraferrum/releases/latest/download/install.sh | sh
set -eu
command -v bun >/dev/null 2>&1 || {
  echo "castra needs Bun 1.5.0 or newer. Install it, then run this again: https://bun.com" >&2
  exit 1
}
command -v docker >/dev/null 2>&1 || echo "castra: Docker is not here. The console needs it for Postgres, or DATABASE_URL." >&2
releases="${CASTRA_RELEASES_URL:-https://github.com/hieplam/castraferrum/releases}"
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
cd "$dir"
curl -fsSL "$releases/latest/download/castra.mjs" -o castra.mjs
# No input: with "curl | sh" the rest of this script is the input.
bun --no-env-file castra.mjs install </dev/null
