#!/usr/bin/env bash
#
# record-smoke-sha.sh — re-record the expected normalised digest for the
# bloodspill smoke run (JAISIU-5379).
#
# This is the ONLY supported way to change `fixtures/smoke-quickstart.sha256`.
# Run it when the router's behaviour changed ON PURPOSE, and put the re-record
# in the SAME commit as the behaviour change — a sha re-recorded on its own is
# a rubber stamp, not a gate.
#
# The recorded value is the NORMALISED digest (runtime_ms dropped, everything
# else compared exactly) — the same value `smoke-route.sh` computes. It is NOT
# the raw sha of the result file: the result carries a wall-clock measurement,
# so a raw sha encodes machine speed, not the router.
#
# Usage:
#   packages/bloodspill/scripts/record-smoke-sha.sh
#   BLOODSPILL_BIN=/path/to/bloodspill packages/bloodspill/scripts/record-smoke-sha.sh
#
# Exit codes: 0 recorded, 1 no binary / route failed.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FIXTURE="$HERE/fixtures/smoke-quickstart.json"
OUT="${TMPDIR:-/tmp}/bloodspill-smoke-record"

BIN="${BLOODSPILL_BIN:-$HERE/bloodspill}"
if [ ! -x "$BIN" ]; then
  echo "record-smoke-sha: no bloodspill binary at $BIN — build with $HERE/scripts/build-bloodspill.sh" >&2
  exit 1
fi

mkdir -p "$OUT"
cp "$FIXTURE" "$OUT/problem.json"
"$BIN" "$OUT/problem.json" > "$OUT/result.json"

DIGEST="$(node -e '
  const fs = require("fs");
  const d = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  delete d.runtime_ms;
  const canon = (v) =>
    Array.isArray(v) ? v.map(canon) : v && typeof v === "object"
      ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])]))
      : v;
  process.stdout.write(JSON.stringify(canon(d)));
' "$OUT/result.json" | sha256sum | cut -d' ' -f1)"

printf '%s\n' "$DIGEST" > "$HERE/fixtures/smoke-quickstart.sha256"
echo "record-smoke-sha: recorded $DIGEST"
echo "record-smoke-sha: -> $HERE/fixtures/smoke-quickstart.sha256"
