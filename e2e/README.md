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
# Headless, under Xvfb (Linux). Critical flows (what CI runs):
xvfb-run -a -s "-screen 0 1280x800x24" npm test
# Ad-hoc QA specs:
xvfb-run -a -s "-screen 0 1280x800x24" npm run qa
```

The specs open wikis through the native File menu and the GTK folder dialog.
The webview cannot reach those, so `native.ts` sends real X key events with
`xdotool` (`apt-get install -y xdotool`).

`TIDDLY_E2E_BIN` points at another binary (default:
`$CARGO_TARGET_DIR/debug/tiddly`, else `src-tauri/target/debug/tiddly`).

`npm run build:app` runs `vite build`, not `npm run build`, because `tsc`
reports errors on `main`. The `tauri/custom-protocol` feature makes the app
load the built `dist/`, so you do not need a Vite dev server.

## Critical flows and QA specs

The specs are in two folders. Playwright runs each folder as a project.

- `tests/` holds **critical user flows**, one flow per spec file: for
  example, create a wiki and write a tiddler in it. CI runs this folder
  (`npm test`) and every spec must pass. Add a spec here only for a flow
  that a release must not break and that only the real app can check
  (native menus and dialogs, the webview, files on disk). Check a single
  widget, view or plugin with vitest (`tests/` at the repository root)
  instead: it is much faster.
- `qa/` holds **ad-hoc QA**: screenshots, layout and contrast checks, and
  one-off checks of a change. CI does not run this folder (`npm run qa`).
  It is the default place for a new spec.

## Write tests

- Drive the app as a user does. Do not call Tauri commands or TiddlyWiki
  APIs to make a change. Read state from disk or from the page to assert.
- `dom.ts` finds elements in the shell (`shell(page)`) or in the wiki iframe
  (`wiki(page)`). The plugin's own `click` reaches through overlays, so
  `click` here waits until the element is on top and then sends the pointer
  events a real click sends.
- `capture(page, name, expectations)` (`capture.ts`) saves a native
  screenshot of the window to `e2e/.shots/<name>.png` (or `QA_OUT`). It also
  writes `<name>.json` with up to three claims about what the picture shows.
  Open each picture and check the claims.

## Demo video clips

`npm run demo` records the clips that the landing page's demo video plays
(`web/demo`). It starts the app built with `npm run build:app` on a seeded
wiki (`demo/seed.ts`), then drives it with the real X pointer and keys while
ffmpeg grabs the screen. The app renders at `GDK_SCALE=2`, so the screen must
be at least 2800x1800. It also needs `ffmpeg` and `xdotool`. No model runs:
the app's agent dock and board start `demo/bin/claude`, a scripted stand-in
for the agent CLI (`demo/fake-agent.ts`) that writes fixed notes and replies
in the CLI's stream-json:

```sh
xvfb-run -a -s "-screen 0 3000x2000x24" npm run demo
```

Each clip is `<id>.mp4` and `<id>.json` (the pointer's path, its clicks and
where the video zooms) in `web/demo/public/clips/` (`DEMO_OUT` overrides).
`DEMO_ONLY=note,board` records only those clips; the other steps still run.

## Home page hero shots

`npm run hero-shots` takes the pictures in the home page's hero
(`web/static/img/hero/`): ten plugins at work in the app built with
`npm run build:app`, each as a close-up, in light and dark. It also puts them in
one grid for posts, `e2e/.shots/hero-grid-<theme>.png`. Add a shot to `SHOTS` in
`demo/hero-shots.ts` and to `web/src/lib/hero-shots.ts`. Run it again when the
UI changes:

```sh
xvfb-run -a -s "-screen 0 3000x2000x24" npm run hero-shots
```

## Sync specs

The specs in `tests/supabase/` need the local Supabase stack (`npx supabase
start`) and an app built against it, with the e2e sign-in hook. The default
run leaves them out; they fail, never skip, when `TIDDLY_SUPABASE_URL` is
unset. CI runs them in the `supabase-tests` workflow.
`11-two-device-sync.spec.ts` runs two apps side by side as two devices signed
in to one account, each with its own home and app data.

```sh
export VITE_E2E=1 VITE_SUPABASE_URL=http://127.0.0.1:54321 \
  VITE_SUPABASE_ANON_KEY=<ANON_KEY from `npx supabase status`>
npm run build:app
TIDDLY_SUPABASE_URL=http://127.0.0.1:54321 \
  xvfb-run -a -s "-screen 0 2600x880x24" npm run test:supabase
```

Google sign-in cannot run in a test. The spec checks that "Continue with
Google" opens the right authorize URL (a stand-in `xdg-open` records it), then
signs each app in by handing supabase-js a session for a test account
(`window.__tiddlySupabase`, set only when `VITE_E2E=1`). Everything after
that goes through the UI. `screen.ts` captures the whole X screen, so the
shots show both native windows, and records the run to
`two-device-sync.mp4`.

## Real Anki (local only)

The Playwright suite uses a fake AnkiConnect. `anki/real-anki.sh` runs a real
Anki with AnkiConnect instead, so an agent can check Anki work against the
real thing. CI does not run it.

```sh
./e2e/anki/real-anki.sh          # smoke: start, run anki/smoke.py, stop
./e2e/anki/real-anki.sh start    # leave Anki running on the port
./e2e/anki/real-anki.sh stop
```

- The script installs pinned Anki (`aqt`) into a venv and clones a pinned
  AnkiConnect into `e2e/.anki/` (`TIDDLY_ANKI_DIR` overrides). The first run
  installs about 600 MB.
- Each start builds a new collection with `anki/seed.py`: a `tiddly-e2e`
  profile and the `tiddly-e2e::Basic` and `tiddly-e2e::Cloze` decks. Your own
  Anki profiles are never opened.
- Anki runs with the Qt `offscreen` platform, so it needs no display.
- AnkiConnect listens on `127.0.0.1:8765` (`TIDDLY_ANKI_PORT` overrides).
  The script stops if something already answers on that port, so it does
  not touch an Anki you have open.
- `anki/smoke.py` checks the AnkiConnect v1 calls tiddly uses. Add a check
  there when tiddly starts to use another call.
