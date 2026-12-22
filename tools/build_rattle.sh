#!/bin/bash
# Compiles the native x86-64 Linux ELF binary `build/ascii-eye-rattle` directly
# from Rattle (.rt) source using Anthropic's Rattle toolchain (AnTT + stage0 backend).
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
RATTLE_DIR="${RATTLE_DIR:-$ROOT/rattle-src}"
ANTT="${ANTT:-$RATTLE_DIR/antt/target/release/antt}"
STAGE0="${STAGE0:-$RATTLE_DIR/rattle/reference/stage0/stage0.sh}"

if [ ! -x "$ANTT" ] || [ ! -x "$STAGE0" ]; then
    cat >&2 <<EOF
error: Anthropic's Rattle toolchain not found under: $RATTLE_DIR

To build the native x86-64 Rattle engine from source:
  1. Clone Rattle:
       git clone https://github.com/anthropics/rattle "$ROOT/rattle-src"
  2. Build the AnTT compiler (requires Rust/Cargo):
       cargo build --release --manifest-path "$ROOT/rattle-src/antt/Cargo.toml"
  3. Re-run this script (or set RATTLE_DIR=/path/to/rattle):
       ./tools/build_rattle.sh
EOF
    exit 1
fi

mkdir -p "$ROOT/build"
CRATES="$ROOT/build/crates.list"
WORK="$ROOT/build/stage0_work"
OUT="$ROOT/build/ascii-eye-rattle"

cat > "$CRATES" << EOF
core $ROOT/core_rt/src/lib.rt
ascii_eye $ROOT/engine/src/main.rt
EOF

rm -rf "$WORK"
echo "[rattle] Compiling core_rt + engine (.rt) -> $OUT ..."
ANTT="$ANTT" JOBS="${JOBS:-4}" JOB_MEMORY="${JOB_MEMORY:-2}" WORK="$WORK" \
    "$STAGE0" --unproved "$CRATES" "$OUT"

chmod +x "$OUT"
echo "[rattle] Built successfully:"
ls -lh "$OUT"
file "$OUT"
