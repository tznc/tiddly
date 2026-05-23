# Architecture Overview

This is a Tauri desktop application that embeds TiddlyWiki in an iframe and persists tiddlers as `.tid` files on disk. There are three process tiers.

## Process Model

```
┌─────────────────────────────────────────────────┐
│  React shell (Vite dev server / Tauri webview)  │
│  src/App.tsx, src/Wiki.tsx                      │
│                                                 │
│  window.__TW_TAURI_BRIDGE__ = bridge object     │
│                        │                        │
│  ┌──────────────────────▼──────────────────┐   │
│  │  TiddlyWiki iframe  (/wiki/index.html)  │   │
│  │  tauri-syncadaptor.ts (runs inside TW)  │   │
│  │  accesses window.parent.__TW_TAURI_BRIDGE__ │
│  └──────────────────────────────────────────┘  │
└───────────────────────┬─────────────────────────┘
                        │ tauri::invoke() IPC
                        ▼
┌─────────────────────────────────────────────────┐
│  Rust backend  (src-tauri/src/lib.rs)           │
│  AppCore → WikiStore → tiddlers/*.tid on disk   │
└─────────────────────────────────────────────────┘
```

## Startup / Onboarding Flow

1. React mounts → calls `get_startup_state` (`lib.rs:180`).
2. Rust `AppCore::initialize` (`lib.rs:264`) opens the last-used wiki from SQLite (`~/Library/Application Support/com.tiddly.app/tiddly.db`). If no prior record, returns `onboarding: true`.
3. If `onboarding: true`, `App.tsx:90` renders the onboarding screen. **The wiki iframe is never mounted until the user picks a folder.** No syncadaptor → no disk access → no save logs.
4. User clicks "Open Wiki…" → `dialog::open` → `open_desktop_path` (`lib.rs:193`) canonicalises the path, upserts a record in SQLite, calls `AppCore::switch_wiki`, returns new `StartupState` with `onboarding: false`.
5. React renders `<Wiki wikiId={...}>` → iframe loads `public/wiki/index.html`.

## Bridge Surface

`src/wiki/bridge.ts` exports a plain object (`bridge`) that wraps `tauriInvoke` for each command:

| Method | Tauri command | Rust handler |
|---|---|---|
| `tw_get_status` | `tw_get_status` | `lib.rs:825` |
| `tw_get_skinny_tiddlers` | `tw_get_skinny_tiddlers` | `lib.rs:835` |
| `tw_reload_wiki_store` | `tw_reload_wiki_store` | `lib.rs:845` |
| `tw_get_tiddler` | `tw_get_tiddler` | `lib.rs:851` |
| `tw_put_tiddler` | `tw_put_tiddler` | `lib.rs:861` |
| `tw_delete_tiddler` | `tw_delete_tiddler` | `lib.rs:873` |

`installTauriBridge()` sets `window.__TW_TAURI_BRIDGE__` on the parent window. The bridge is **also** pushed to `iframe.contentWindow.__TW_TAURI_BRIDGE__` via a `ref` callback in `Wiki.tsx` (synchronous, fires before iframe fetch).

The syncadaptor resolves it via `window.__TW_TAURI_BRIDGE__ ?? window.parent.__TW_TAURI_BRIDGE__` (`tauri-syncadaptor.ts:157`). The parent fallback handles cases where the inner window replaces itself on navigation.

### Command naming convention

- Keep `tw_*` prefix for syncadaptor-facing tiddler sync commands.
- RAG / semantic search commands are **not** syncadaptor commands and must **not** use the `tw_` prefix.
- Use names like `semantic_search`, `rag_index_status`, and `rag_reindex`.

## React shell API (`src/lib/api.ts`)

Typed Tauri invoke wrappers for the React shell live in [`src/lib/api.ts`](src/lib/api.ts). Use **arrow function exports only** (`export const name = (...) => ...`); do not use `export function` declarations.

## Syncadaptor Lifecycle

The compiled syncadaptor (`src/wiki/template-src/tauri-syncadaptor.ts`) is bundled into the wiki by the Vite plugin (see below). TW's syncer calls:

1. `isReady()` — returns `hasStatus`. Until `getStatus` succeeds, **syncer is completely disabled** — no reads, no writes.
2. `getStatus` → `tw_get_status` → returns username, readOnly, wikiRootPath.
3. `getSkinnyTiddlers` → `tw_get_skinny_tiddlers` → rescans `tiddlers/` on Rust side, returns title+metadata without body.
4. `loadTiddler(title)` → `tw_get_tiddler` → returns full tiddler fields including `text`.
5. `saveTiddler(tiddler)` → `tw_put_tiddler` → writes `tiddlers/<title>.tid` on disk; logs `[tiddly] tw_put_tiddler ok` in the top-frame console.
6. `deleteTiddler(title)` → `tw_delete_tiddler` → removes the `.tid` file.
7. `getUpdatedTiddlers` → `tw_get_skinny_tiddlers` again, diffs against syncer's `tiddlerInfo` to detect external edits.

Syncadaptor logs (`TauriLocalAdaptor:` prefix) appear **only in the iframe DevTools context** — switch the Console frame dropdown to the `/wiki/index.html` frame.

## WikiStore / Disk Layout

```
<wiki root>/
  tiddlers/           ← one .tid file per tiddler
    $__SiteTitle.tid
    $__StoryList.tid
    MyNote.tid
    ...
  tiddlywiki.info     ← TW project file written by ensure_wiki_info()
```

`WikiStore::new` (`lib.rs:555`) creates `tiddlers/`, writes `tiddlywiki.info`, loads all `.tid` files. If the folder is **empty**, it seeds defaults: `GettingStarted.tid` plus four system tiddlers (`$:/DefaultTiddlers`, `$:/StoryList`, `$:/HistoryList`, `$:/SiteTitle`). If the folder is **non-empty**, disk state is used as-is.

`reload_from_disk` re-walks `tiddlers/` without touching existing state tiddlers, so external edits (e.g. a text editor writing to the folder) are reflected on the next `getUpdatedTiddlers` poll.

## Vite Plugin / Wiki Template Build

`vite.config.ts` registers `tiddlyBuildPlugin()` from [`src/build/vite-plugin-tiddlywiki.ts`](src/build/vite-plugin-tiddlywiki.ts). On `buildStart` / dev watcher triggers:

1. **Template snapshot** — `src/wiki/template/` is copied into `src/wiki/.generated/template/` (static tiddlers: core UI overrides, saver stub, theme pointer, etc.).
2. **Generated tiddlers** — First-party (or vendored) sources are compiled into `.generated/template/tiddlers/`. Examples in this repo:
   - **Sync adaptor** — app-specific; `module-type: syncadaptor`.
   - **Shell widgets** — `module-type: widget` (React bundled; base widget external).
   - **In-tree plugins** — any extra entry point can follow the same esbuild → `.tid` pattern (e.g. trash: `module-type: widget`).
   - **Theme / plugin pack** — `plugin.info` + child files → one `type: application/json` pack tiddler.
3. **TiddlyWiki CLI** — `node …/tiddlywiki.js <generatedTemplateDir> --output public/wiki --build app` produces `public/wiki/index.html`.

Watch targets must list every source tree the Vite plugin compiles (template, each TS entry, theme dir, etc.) so dev edits trigger rebuild + full reload of `/wiki/index.html`.

The built HTML contains TW core, embedded plugin tiddlers, and template-only content — **not** the user’s wiki folder. The baked `$:/StoryList` is replaced by disk after first successful sync.

## Portable TiddlyWiki 5 plugins (webview)

In TiddlyWiki 5, a **portable plugin** is an installable unit made of ordinary **tiddlers**: titles under `$:/plugins/...`, packaged as a **`plugin.info` + tiddlers** tree (filesystem or wiki import), or as one **`application/json`** plugin tiddler whose body is `{ "tiddlers": { … } }`. Modules use standard **`module-type`** values (`widget`, `filter`, `syncadaptor`, `saver`, etc.), wikitext, styles, and core APIs (`$tw.wiki`, `$tw.hooks`, navigator `tm-*` messages). Anything that only relies on those is **webview-portable**: it runs entirely inside `/wiki/index.html` with no Node or custom host.

**This app does not load arbitrary plugin folders at runtime.** All portable behavior you want in the **shipped** wiki must be **merged into the template** that `tiddlyBuildPlugin` copies and the TW CLI builds. User wikis on disk stay normal `tiddlers/*.tid`; the HTML shell is rebuilt from repo sources.

### Embedding an existing portable plugin

| Source you have | What to do in this repo |
|-----------------|-------------------------|
| **`.tid` files** (or export from TW) | Add them under [`src/wiki/template/tiddlers/`](src/wiki/template/tiddlers/) with correct `title:` / fields. Names like `$__plugins_…` map to `$:/plugins/…`. |
| **JSON plugin tiddler** (`application/json` + `plugin-type`) | Either drop it in `template/tiddlers/` as-is, or **split** it in development (like the theme): `plugin.info` + one file per inner tiddler + optional `.meta`, then add a small generator that re-emits the JSON pack if you want to compile CSS/TS into that pack. |
| **Upstream plugin folder** (`plugin.info` + files) | Copy the inner tiddlers (or the single JSON pack) into `template/tiddlers/`, or teach [`vite-plugin-tiddlywiki.ts`](src/build/vite-plugin-tiddlywiki.ts) to read that folder and emit one pack tiddler—same idea as the theme generator. |
| **TypeScript / bundler** | Add an esbuild `entryPoints` target; emit one `application/javascript` tiddler per TW module contract (`module-type`, `title` matching `$:/plugins/…`). Keep `$:/core/modules/widgets/widget.js` **external** when subclassing TW’s `widget`. Register output paths in **`watchTargets`**. |

There is **no automatic discovery** of `src/wiki/plugins/**` (or of arbitrary folders on disk). Each compiled artifact is **explicitly** listed in the Vite plugin so builds stay deterministic.

### Conventions (any portable plugin)

- **Modules** — TW runs CJS-style plugin bodies; `exports["export-name"]` becomes `<$export-name>` / filter operators / etc., per `module-type`.
- **UI** — Extra buttons/toolbars use TW tag conventions (`$:/tags/ViewToolbar`, `$:/tags/PageControls`, …). Shadow overrides: ship a tiddler whose `title:` matches the core shadow you replace (repo template filenames encode `$:/` as `$__` in the basename).
- **Data / IPC** — Plugins may call through the **syncadaptor** (saves go to disk via the bridge) like core does. New **Tauri commands** are only needed if you extend the host; pure TW logic does not require Rust changes.
- **Bridge-first graph behavior** — The graph UI/runtime must call `graph_network` and `graph_node_detail` through `window.__TW_TAURI_BRIDGE__` and **must not** use `$tw.wiki` as a fallback snapshot/detail source. Missing bridge APIs should surface explicit errors.
- **Hooks** — `$tw.hooks.addHook("th-navigating", …)` and friends run in the iframe only; use for cross-cutting story/UI behavior.

### First-party layout + tests

Logical “plugin projects” often live under `src/wiki/plugins/<name>/` (source + colocated unit tests for pure TS). The **built** artifacts are still the `.tid` files under `template/tiddlers/` or `.generated/template/tiddlers/`. For generated JS bundles, add expectations to [`tests/bundler.test.ts`](tests/bundler.test.ts) (`widgetBundleCases`); pure helpers can use `*.test.ts` beside the sources.

## Known Pitfalls

### Bridge race (fixed)
Previously `installTauriBridge()` was called in a React `useEffect` and the bridge was injected in `onLoad`. TW boot ran `getStatus` before either fired, so `hasStatus` stayed false and sync was silently disabled for the entire session. Fixed by calling `installTauriBridge()` at module scope in `Wiki.tsx` and injecting into `contentWindow` via a `ref` callback (synchronous, pre-fetch).

### State tiddler seeding (fixed)
`ensure_required_system_tiddlers` was called on every `reload_from_disk`, which rewrote `$:/StoryList` to `[[GettingStarted]]` on every external reload trigger — hiding user tiddlers in the story river. Fixed: seeding now runs only when the folder is empty (`WikiStore::new` empty-folder branch).

### Widget guard typo (`aif` vs `if`)
TW widget sources must use a real `if` guard around browser-only setup (e.g. `$tw?.browser`). A stray `aif` breaks the emitted JS. Fix in place:

```bash
perl -0pi -e 's/\naif \(\$tw\?\.browser\) \{/\nif ($tw?.browser) {/' src/wiki/plugins/tiddly-editor/widgets.tsx
```

### Console logs in iframe context
Syncadaptor logs run inside the iframe. In Chrome DevTools, the top-frame console won't show them. Switch the frame dropdown to the wiki iframe context. Rust-side `eprintln!` goes to the `tauri dev` terminal (stdout).

### SQLite wiki registry
The list of known wikis and the "last opened" pointer live in `~/Library/Application Support/com.tiddly.app/tiddly.db`. Deleting this file resets to onboarding without affecting any wiki content.
