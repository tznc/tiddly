# AGENTS.md

Tiddly is a Tauri desktop app. A React shell (`src/`) embeds TiddlyWiki in an iframe (`/wiki/index.html`). The iframe syncadaptor calls Rust over the Tauri bridge. Rust (`src-tauri/`) stores each tiddler as a `.tid` file in `<wiki>/tiddlers/`. The same app also runs on tiddly.app through the Docusaurus site in `web/`, with a wasm core in `src-tauri/web-core`.

## Rules

- **Command names.** Use the `tw_` prefix only for syncadaptor commands (`tw_get_tiddler`, `tw_put_tiddler` and so on). Shell commands such as `import_tiddler_files`, `semantic_search`, `rag_*` and `cite_*` have no prefix.
- **`src/lib/api.ts`.** Export arrow functions only (`export const name = (...) => ...`). Do not use `export function`.
- **UI.** Build React UI from shadcn/ui primitives: `src/components/` for the shell, `src/wiki/plugins/components/` for iframe plugins. Use custom styling or another library only when the user asks for it. This rule does not apply to TiddlyWiki-native UI (wikitext and templates).
- **Graph.** The graph plugin must get its data from `graph_network` and `graph_node_detail` through `window.__TW_TAURI_BRIDGE__`. It must not fall back to `$tw.wiki`. If a bridge API is missing, show an error.
- **Window messages.** Listen with `onWikiMessage` (shell) or `onShellMessage` (wiki) from `src/wiki/plugins/lib/messages.ts`, not with a `message` listener of your own. Any frame can post here, such as a plugin preview or an embedded page. These helpers drop its messages.
- **Imported files are untrusted.** A dropped `.tid` or `.json` file can contain a `$:/plugins/...` tiddler that runs JS on the next load. Always confirm in a dialog before `import_tiddler_files` writes anything.

## Wiki build

The shipped wiki is built from repo sources. Built-in plugins are compiled in, and nothing in `src/wiki/plugins/` is discovered automatically. A third-party plugin pack in the user's wiki loads at boot only after the user approves it (`plugin_boot_state`).

- `src/build/vite-plugin-tiddlywiki.ts` copies `src/wiki/template/`, compiles each plugin into `src/wiki/.generated/template/tiddlers/`, then runs the TiddlyWiki CLI to write `public/wiki/index.html`. Run it on its own with `npm run build:wiki`.
- A built-in pack is titled `$:/plugins/tiddly-app-<name>` (`pluginTitle`), a namespace that `refuse_reserved` in `plugins.rs` keeps from other plugins. The tiddlers inside it are titled `$:/plugins/tiddly-app-<name>/...`. `former_titles.rs` updates wikis that hold the titles from before (`$:/plugins/tiddly-<name>/...`): add a new built-in plugin to its `NAMES`.
- To add a compiled plugin, register it in that file:
  1. Add a header with a `$:/plugins/<slug>/...` title and `module-type`, or a `plugin.info` for a JSON plugin pack.
  2. Add every source directory to `watchTargets`.
  3. Call the generator from the `Promise.all` in `buildWiki`.
  4. In esbuild, mark `$:/core/modules/widgets/widget.js` as external when the plugin subclasses the TiddlyWiki widget.
- `react` and `react-dom` come from one library module (`src/build/shared-react.ts`), never from a plugin's bundle. A widget that renders wikitext from a React effect has its inner roots drawn after that commit, not inside it.
- On a widget module, the key in `exports["name"]` must match the `<$name>` tag in wikitext.
- Add each new widget bundle to `widgetBundleCases` in `tests/bundler.test.ts`. For a JSON plugin pack, assert its inner tiddlers there.

## Web app on tiddly.app

- There is no separate web build. The Docusaurus site hosts the app. `web/plugins/app-shell.ts` adds the app's routes, builds the wiki iframe and the app's CSS from the repository root, and serves them below `APP_SHELL_BASE` (`web/src/lib/app-shell.ts`).
- The plugin aliases `react` and `react-dom` to the site's copies. The app's files resolve packages from the repository root, so without the alias a page loads two Reacts.
- `npm run build:app-css` removes Tailwind's cascade layers. The site's CSS is in layers, and CSS outside a layer wins.
- No middleware runs on tiddly.app. The plugin writes `_redirects` and `_headers` (the CSP and noindex) after each build. Change them in `web/src/lib/app-shell.ts`.
- Plugins pass the same approval gate as on the desktop. Each wiki keeps its approval key in its own IndexedDB record (`approval` in `src/web/wiki-storage.ts`), apart from the device keys that all wikis share.

## Invariants that broke before

- **Bridge race.** `Wiki.tsx` calls `installTauriBridge()` at module scope and sets the bridge on `iframe.contentWindow` in a `ref` callback. If you move either into `useEffect` or `onLoad`, TiddlyWiki boots first, `getStatus` fails, and the syncer stays off for the whole session with no error.
- **State tiddler seeding.** `WikiStore::new` seeds `GettingStarted` only when the wiki folder is empty. It adds a default `$:/StoryList`, `$:/DefaultTiddlers`, `$:/HistoryList` or `$:/SiteTitle` only when that tiddler is missing. Do not seed from `reload_from_disk`, because an earlier version did and reset `$:/StoryList` on each external edit.
- **Scripts in notes.** `$:/plugins/tauri-shim/block-note-scripts.js` adds a Content-Security-Policy before the first note renders, so HTML in a note cannot reach the bridge. TiddlyWiki modules, `eval` and blob workers still run. A `<script>` element, an inline event handler and `import()` do not. Do not add `'self'` to the policy, because a note's frame could then load the wiki's own files and start its own modules.
- **Frames stay on the app.** `index.html` has a `frame-src` policy, so HTML in a note cannot put a remote page in the wiki's place. Add a source there only if it cannot load content. `block-note-scripts.js` cancels each load of the wiki frame (another page, or the same one anew; anchors and downloads pass), because Chromium shows an error page for a blocked one. It, `index.html` and the tiddly.app policy (`web/src/lib/app-shell.ts`) list the same link schemes (`mailto:` and so on). Inside the wiki, reload with `$tw.reloadWiki()` (`app-reload.js`): `location.reload()` is cancelled. From the shell, `src`, `location.replace()` and `location.assign()` on the frame are cancelled too. Give the iframe a new `key` instead. Do not use `csp` in `tauri.conf.json` for this: it also covers the wiki page, and frames inside notes follow that page.
- **No `window.confirm` in the wiki iframe.** On macOS, `window.confirm` and `window.prompt` return at once there without a dialog, so the button does nothing. Chromium hides the bug. To ask before a deletion, use `confirmInWiki` (`src/wiki/plugins/lib/confirm.ts`), from React or plain DOM code.

## Debugging

- Syncadaptor logs (`TauriLocalAdaptor:`) appear only in the iframe console context. Select the `/wiki/index.html` frame in DevTools. Rust `eprintln!` output goes to the `tauri dev` terminal.
- The wiki registry and the last-opened wiki are in `tiddly.db` in the app data directory (`~/Library/Application Support/com.tiddly.app/` on macOS). Delete it to return to onboarding. Wiki content is not affected.

## Formal verification (LemmaScript)

`npm run verify` translates `//@`-annotated TypeScript to Lean 4 and runs `lake build`. CI fails if a committed generated file is stale.

- **Setup.** Install elan. Clone `midspiral/LemmaScript` to `../LemmaScript` and `namin/velvet` (branch `lemma2`) to `../velvet`. Run `lake exe cache get` once.
- **Files.** `<m>.types.lean` and `<m>.def.lean` are generated: commit them and never edit them. You write `<m>.spec.lean` and `<m>.proof.lean`. Always set `//@ lean-module <plugin>-<file>`, because Lean module names are global.
- **Add a module.** Mark the function `//@ verify`. Add the file to `LemmaScript-files.txt` and to both path lists in `.github/workflows/lemmascript.yml`. Add a `lean_lib` to `lakefile.lean`.
- **Limits (v0.6.22).**
  - A type with a `Record` or `Map` field does not build. Mark it `//@ skip` (see `trash-core.ts`).
  - `.indexOf()` and spreading a `Record` are not supported.
  - Velvet checks loop invariants on `break`. Use a loop condition instead.
  - Wrap regex, `$tw` and nested `Array.from` in an `//@ extern` helper. Do not add `//@ ensures` to an extern unless you must, because it becomes a trusted axiom.
- **Pin.** The `lemmascript@` version in `package.json` must match `ls-ref` in the workflow.
