#!/usr/bin/env bash
#
# smoke-route.sh — the baseline smoke run for bloodspill as the router / PnR
# entry point (JAISIU-5379).
#
# Routes the committed fixture with the native binary twice and asserts the
# two results are byte-identical. It does not build anything: build first with
# scripts/build-bloodspill.sh.
#
# WHAT THIS COMPARES, AND WHY (read before "fixing" it).
#
# The gate compares a NORMALISED digest of the result, not the raw bytes of
# the result file. The result carries `runtime_ms`, a wall-clock measurement.
# A raw sha256 of the result therefore encodes how long the machine took to
# route a 7-step net, which is not a property of the router: it changes with
# load, with the host, and with the build. Comparing raw bytes makes the gate
# fail for reasons that have nothing to do with the router, and "fixing" it by
# re-recording the sha turns the gate into a rubber stamp.
#
# The normalised digest drops `runtime_ms` and nothing else. Every other
# field — the routing decision, the wire length, the bend/via counts, the
# per-net geometry, the search effort — is part of the contract and is
# compared exactly. The normalisation is a deterministic re-serialisation
# (sorted keys, no whitespace), so the same result always yields the same
# digest.
#
# MEASURED 2026-12-30: the gate previously compared the RAW sha of the result
# against `fixtures/smoke-quickstart.sha256` =
# bf489875a9995391ead7c8063f7b83cb9b9bb9392c3d2e48464cf3575f52b87f.
# That value was NOT reproducible from ANY source state in the repo: the source
# (main/router/run/model/tracks .blood), the fixture, the Blood version
# (0.0.26) and the clang version (18.1.3) were all byte-identical to the
# recorded state, and the determinism check itself passed — yet the sha
# differed. The gate was also referenced by NOTHING (no CI job, no hook, no
# doc), so the mismatch was never observed.
#
# Usage:
#   packages/bloodspill/scripts/smoke-route.sh [--out <dir>]
#   BLOODSPILL_BIN=/path/to/bloodspill packages/bloodspill/scripts/smoke-route.sh
#
# Exit codes: 0 deterministic match, 1 mismatch / missing binary, 2 usage.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FIXTURE="$HERE/fixtures/smoke-quickstart.json"
EXPECTED="$(cat "$HERE/fixtures/smoke-quickstart.sha256" 2>/dev/null || true)"
OUT="${TMPDIR:-/tmp}/bloodspill-smoke"

while [ $# -gt 0 ]; do
  case "$1" in
    --out) OUT="${2:?--out needs a dir}"; shift 2 ;;
    -h|--help) sed -n '1,20p' "$0"; exit 0 ;;
    *) echo "smoke-route: unknown argument $1" >&2; exit 2 ;;
  esac
done

BIN="${BLOODSPILL_BIN:-$HERE/bloodspill}"
if [ ! -x "$BIN" ]; then
  echo "smoke-route: no bloodspill binary at $BIN — build with $HERE/scripts/build-bloodspill.sh" >&2
  exit 1
fi

# Normalise a result file into its stable digest. `runtime_ms` is the only
# wall-clock field in the schema (src/main.blood:98); it is dropped and
# nothing else. jq is not assumed to exist.
normalise() {
  node -e '
    const fs = require("fs");
    const d = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    delete d.runtime_ms;
    const canon = (v) =>
      Array.isArray(v) ? v.map(canon) : v && typeof v === "object"
        ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])]))
        : v;
    process.stdout.write(JSON.stringify(canon(d)));
  ' "$1"
}

digest() {
  normalise "$1" | sha256sum | cut -d' ' -f1
}

mkdir -p "$OUT"
cp "$FIXTURE" "$OUT/problem.json"

"$BIN" "$OUT/problem.json" > "$OUT/result-a.json"
"$BIN" "$OUT/problem.json" > "$OUT/result-b.json"

A="$(digest "$OUT/result-a.json")"
B="$(digest "$OUT/result-b.json")"

if [ "$A" != "$B" ]; then
  echo "smoke-route: NOT deterministic — $A != $B" >&2
  exit 1
fi
if [ -n "$EXPECTED" ] && [ "$A" != "$EXPECTED" ]; then
  echo "smoke-route: normalised sha256 $A differs from recorded $EXPECTED" >&2
  echo "smoke-route: if the router's BEHAVIOUR changed on purpose, re-record with:" >&2
  echo "smoke-route:   packages/bloodspill/scripts/record-smoke-sha.sh" >&2
  exit 1
fi

echo "smoke-route: OK $A  ($OUT/result-a.json)"
