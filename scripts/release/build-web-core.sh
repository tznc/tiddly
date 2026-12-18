#!/usr/bin/env bash
# Builds the Rust core (src-tauri/web-core) for wasm32 and writes its
# wasm-bindgen ES module to OUT_DIR, for the web app's worker.
# Usage: build-web-core.sh OUT_DIR
set -euo pipefail

out=${1:?usage: build-web-core.sh OUT_DIR}
root=$(cd "$(dirname "$0")/../.." && pwd)

(cd "$root/src-tauri" && cargo build -p tiddly-web-core --target wasm32-unknown-unknown --release --locked)

# The CLI must match the wasm-bindgen crate in Cargo.lock.
version=$(awk '/^name = "wasm-bindgen"$/ { getline; gsub(/"/, "", $3); print $3; exit }' "$root/src-tauri/Cargo.lock")
if [ "$(wasm-bindgen --version 2>/dev/null | cut -d' ' -f2)" != "$version" ]; then
  cargo install --locked wasm-bindgen-cli --version "$version"
fi
wasm-bindgen --target web --no-typescript --out-dir "$out" \
  "$root/src-tauri/target/wasm32-unknown-unknown/release/tiddly_web_core.wasm"
