# AGENTS.md

Tiddly is a Tauri desktop app. A React shell (`src/`) embeds TiddlyWiki in an iframe (`/wiki/index.html`). The iframe syncadaptor calls Rust over the Tauri bridge. Rust (`src-tauri/`) stores each tiddler as a `.tid` file in `<wiki>/tiddlers/`. The same app also runs on tiddly.app through the Docusaurus site in `web/`, with a wasm core in `src-tauri/web-core`.

## Rules

- **Command names.** Use the `tw_` prefix only for syncadaptor commands (`tw_get_tiddler`, `tw_put_tiddler` and so on). Shell commands such as `import_tiddler_files`, `semantic_search`, `rag_*` and `cite_*` have no prefix.
- **`src/lib/api.ts`.** Export arrow functions only (`export const name = (...) => ...`). Do not use `export function`.
- **UI.** Build React UI from shadcn/ui primitives: `src/components/` for the shell, `src/wiki/plugins/components/` for iframe plugins. Use custom styling or another library only when the user asks for it. This rule does not apply to TiddlyWiki-native UI (wikitext and templates).
- **Graph.** The graph plugin must get its data from `graph_network` and `graph_node_detail` through `window.__TW_TAURI_BRIDGE__`. It must not fall back to `$tw.wiki`. If a bridge API is missing, show an error.
- **Imported files are untrusted.** A dropped `.tid` or `.json` file can contain a `$:/plugins/...` tiddler that runs JS on the next load. Always confirm in a dialog before `import_tiddler_files` writes anything.

## Wiki build

The shipped wiki is built from repo sources. The app does not load plugin folders at runtime, and nothing in `src/wiki/plugins/` is discovered automatically.

- `src/build/vite-plugin-tiddlywiki.ts` copies `src/wiki/template/`, compiles each plugin into `src/wiki/.generated/template/tiddlers/`, then runs the TiddlyWiki CLI to write `public/wiki/index.html`. Run it on its own with `npm run build:wiki`.
- To add a compiled plugin, register it in that file:
  1. Add a header with a `$:/plugins/<slug>/...` title and `module-type`, or a `plugin.info` for a JSON plugin pack.
  2. Add every source directory to `watchTargets`.
  3. Call the generator from the `Promise.all` in `buildWiki`.
  4. In esbuild, mark `$:/core/modules/widgets/widget.js` as external when the plugin subclasses the TiddlyWiki widget.
- On a widget module, the key in `exports["name"]` must match the `<$name>` tag in wikitext.
- Add each new widget bundle to `widgetBundleCases` in `tests/bundler.test.ts`. For a JSON plugin pack, assert its inner tiddlers there.

## Invariants that broke before

- **Bridge race.** `Wiki.tsx` calls `installTauriBridge()` at module scope and sets the bridge on `iframe.contentWindow` in a `ref` callback. If you move either into `useEffect` or `onLoad`, TiddlyWiki boots first, `getStatus` fails, and the syncer stays off for the whole session with no error.
- **State tiddler seeding.** `WikiStore::new` seeds `GettingStarted` only when the wiki folder is empty. It adds a default `$:/StoryList`, `$:/DefaultTiddlers`, `$:/HistoryList` or `$:/SiteTitle` only when that tiddler is missing. Do not seed from `reload_from_disk`, because an earlier version did and reset `$:/StoryList` on each external edit.

## Debugging

- Syncadaptor logs (`TauriLocalAdaptor:`) appear only in the iframe console context. Select the `/wiki/index.html` frame in DevTools. Rust `eprintln!` output goes to the `tauri dev` terminal.
- The wiki registry and the last-opened wiki are in `tiddly.db` in the app data directory (`~/Library/Application Support/com.tiddly.app/` on macOS). Delete it to return to onboarding. Wiki content is not affected.

## Formal verification (LemmaScript)

Some pure plugin logic carries Lean proofs. Before you change a file listed in `LemmaScript-files.txt`, read [`src/wiki/plugins/AGENTS.md`](src/wiki/plugins/AGENTS.md).
