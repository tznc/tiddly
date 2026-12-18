//! Smoke tests for the wasm32 build. Run from src-tauri/ with
//! `wasm-bindgen-cli` installed at the version of `wasm-bindgen` in Cargo.lock:
//!
//! ```sh
//! CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUNNER=wasm-bindgen-test-runner \
//!   cargo test -p tiddly-web-core --target wasm32-unknown-unknown
//! ```
//!
//! The tests run in headless Chrome (`CHROMEDRIVER` or `chromedriver` on PATH).
//! A WikiStore test needs the `Fs` trait (PR #316) and comes with it.
#![cfg(target_arch = "wasm32")]

use wasm_bindgen_test::{wasm_bindgen_test, wasm_bindgen_test_configure};

wasm_bindgen_test_configure!(run_in_browser);

#[wasm_bindgen_test]
fn in_memory_sqlite_runs_a_query() {
    let conn = rusqlite::Connection::open_in_memory().unwrap();
    let one: i64 = conn.query_row("select 1", [], |row| row.get(0)).unwrap();
    assert_eq!(one, 1);
}
