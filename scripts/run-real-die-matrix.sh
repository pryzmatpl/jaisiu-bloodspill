#!/usr/bin/env bash
#
# Run the real-die routing benchmark across the delivered dies.
#
# Each entry: <label> <placed.def> <gridUm> <maxIter> <timeoutSec>
#
# The report goes to packages/bloodspill/docs/real-dies/<label>.json, and the
# whole run's summary JSON is printed at the end.
#
# Usage (as a bounded job):
#   packages/bloodspill/scripts/run-real-die-matrix.sh
set -euo pipefail

ROOT="${JAISIU_REPO_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)/..}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
REPO="$ROOT"
LEF="${PHOTONIP_LEF:-/tmp/sg13g2_stdcell.lef}"
BLOOD="${BLOODSPILL_BIN:-$REPO/packages/bloodspill/bloodspill}"
OUT_DIR="$REPO/packages/bloodspill/docs/real-dies"
TSX="$REPO/node_modules/.bin/tsx"
mkdir -p "$OUT_DIR"

if [ ! -f "$LEF" ]; then
  echo "no stdcell LEF at $LEF (set PHOTONIP_LEF)" >&2
  exit 1
fi
if [ ! -x "$BLOOD" ]; then
  echo "no bloodspill binary at $BLOOD (set BLOODSPILL_BIN)" >&2
  exit 1
fi

run_one() {
  local label="$1" def="$2" grid="$3" iter="$4" timeout_s="$5"
  local out="$OUT_DIR/$label.json"
  echo "=== $label (grid=$grid iter=$iter) ==="
  if timeout "$timeout_s" "$TSX" "$REPO/packages/bloodspill/scripts/bench-real-dies.mjs" \
      --def "$def" --lef "$LEF" --blood "$BLOOD" \
      --grid "$grid" --max-iter "$iter" --out "$out" 2>&1 | tail -3; then
    echo "--- wrote $out"
  else
    echo "!!! $label FAILED/TIMEOUT"
    echo "{\"design\":\"$label\",\"failed\":true}" > "$out"
  fi
}

P=packages/photonip/runs

# --- PhotonIP INT8 NPU, 32x32 (int8npu-fit): real placed partitions ----------
run_one int8npu-fit-p0_1 "$P/int8npu-fit/harden/pnr/partition-p0_1.placed.def" 10 3 900
run_one int8npu-fit-p2_0 "$P/int8npu-fit/harden/pnr/partition-p2_0.placed.def" 10 3 1800

# --- protoemu (granit pe8) partitions ---------------------------------------
run_one protoemu-m3-p0_0 "$P/protoemu-m3/harden/pnr/partition-p0_0.placed.def" 10 3 1200

# Summary
echo "=== SUMMARY ==="
for f in "$OUT_DIR"/*.json; do
  [ -f "$f" ] || continue
  echo "$(basename "$f" .json): $(cat "$f" | head -c 400)"
  echo
done
