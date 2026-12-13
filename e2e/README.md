# End-to-end tests

Stock `@playwright/test` drives the real app: the Rust backend, the webview,
the TiddlyWiki iframe and real `.tid` files on disk. The suite mocks nothing.

The app gets [tauri-plugin-playwright](https://github.com/srsholmes/tauri-playwright)
only when you build it with the `e2e` Cargo feature, and only in debug
builds (`src-tauri/src/e2e.rs`). The plugin listens on the Unix socket that
`TIDDLY_E2E_SOCKET` names. No browser starts. The tests send scripts to the
app's webview over that socket.

Each spec file starts its own app (`harness.ts`) with a fresh `HOME` and app
data dir in a temp folder. The tests in one file share that app and run in
order. The app log goes to `app.log` in the same temp folder.

## Run

```sh
cd e2e
npm ci
# Builds dist/ and the debug app with the plugin. Run again after a change.
npm run build:app
# Headless, under Xvfb (Linux):
xvfb-run -a -s "-screen 0 1280x800x24" npm test
```

`TIDDLY_E2E_BIN` points at another binary (default:
`$CARGO_TARGET_DIR/debug/tiddly`, else `src-tauri/target/debug/tiddly`).

`npm run build:app` runs `vite build`, not `npm run build`, because `tsc`
reports errors on `main`. The `tauri/custom-protocol` feature makes the app
load the built `dist/`, so you do not need a Vite dev server.

## Write tests

- Drive the app as a user does. Do not call Tauri commands or TiddlyWiki
  APIs to make a change. Read state from disk or from the page to assert.
- `capture(page, name, expectations)` (`capture.ts`) saves a native
  screenshot of the window to `e2e/.shots/<name>.png` (or `QA_OUT`). It also
  writes `<name>.json` with up to three claims about what the picture shows.
  Open each picture and check the claims.
