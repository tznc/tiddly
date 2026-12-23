#!/usr/bin/env bash
# Runs the two-device sync tests (src-tauri/src/sync/live_tests.rs) against
# the local Supabase stack. Start it first with `npx supabase start`.
# To target another project, set TIDDLY_SUPABASE_URL, _ANON_KEY and
# _SERVICE_KEY yourself and run `cargo test --lib sync::live_tests`.
set -euo pipefail
cd "$(dirname "$0")/.."
eval "$(npx supabase status -o env | sed -n 's/^\(API_URL\|ANON_KEY\|SERVICE_ROLE_KEY\)=/export SB_\1=/p')"
export TIDDLY_SUPABASE_URL="$SB_API_URL"
export TIDDLY_SUPABASE_ANON_KEY="$SB_ANON_KEY"
export TIDDLY_SUPABASE_SERVICE_KEY="$SB_SERVICE_ROLE_KEY"
cd src-tauri
cargo test --lib sync::live_tests -- --test-threads 4 --nocapture "$@"
