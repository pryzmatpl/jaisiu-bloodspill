#!/usr/bin/env bash
#
# Build the bloodspill native router binary from packages/bloodspill.
#
# Blood (anomalyco/blood) needs Clang 16+ and the compiler on PATH. Install:
#
#   curl -fsSL https://blood-lang.org/install.sh | sh
#   export PATH="$HOME/.blood/bin:$PATH"
#
# or put the compiler in /opt/blood (what packages/photonip/Dockerfile does).
#
# Usage:
#   packages/bloodspill/scripts/build-bloodspill.sh
#   BLOOD_BIN=/opt/blood/blood BLOOD_CC=clang-18 .../build-bloodspill.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BLOOD_BIN="${BLOOD_BIN:-blood}"
BLOOD_CC="${BLOOD_CC:-clang}"

if ! command -v "$BLOOD_BIN" >/dev/null 2>&1; then
  echo "bloodspill: no '$BLOOD_BIN' on PATH — install Blood 0.0.26 (https://blood-lang.org)" >&2
  exit 1
fi

if ! command -v "$BLOOD_CC" >/dev/null 2>&1; then
  echo "bloodspill: no '$BLOOD_CC' on PATH — Blood's native build needs Clang 16+" >&2
  exit 1
fi

cd "$HERE"
BLOOD_CC="$BLOOD_CC" "$BLOOD_BIN" build
test -x "$HERE/bloodspill"
echo "bloodspill: built $HERE/bloodspill"
