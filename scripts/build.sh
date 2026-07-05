#!/bin/bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"
TARGET="${1:-current}"

cd "$PROJECT_ROOT"

bun scripts/check-rust.ts
bun run check
bun run build

case "$TARGET" in
  current)
    tauri build
    ;;
  mac-arm)
    tauri build --target aarch64-apple-darwin
    ;;
  mac-intel)
    tauri build --target x86_64-apple-darwin
    ;;
  linux)
    tauri build --target x86_64-unknown-linux-gnu
    ;;
  windows)
    CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER="${CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER:-x86_64-w64-mingw32-gcc}" tauri build --target x86_64-pc-windows-gnu --no-bundle
    ;;
  *)
    echo "Unknown target: $TARGET" >&2
    exit 1
    ;;
esac

# Sidecar smoke note:
# Product sidecar build must run the bundled binary with:
#   <path-to-bundled-omp> --smoke-test
# after Tauri copies and signs sidecar resources.
# The prototype does NOT bundle omp; it launches an external selected binary.
