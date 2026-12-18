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

### UI components (shadcn)

For **React UI**, default to **[shadcn/ui](https://ui.shadcn.com/)** (this repo’s config is [`components.json`](components.json)): compose existing primitives rather than bespoke markup and one-off Tailwind layouts.

- **Tauri shell** (`src/App.tsx`, `src/` tree) — add or reuse pieces under [`src/components/`](src/components/) (installed via `npx shadcn@latest add …` unless the project already has the primitive).
- **Wiki iframe bundles** (plugins under [`src/wiki/plugins/`](src/wiki/plugins/)) — prefer [`src/wiki/plugins/components/`](src/wiki/plugins/components/) (mirror shadcn patterns; keep iframe styling consistent with the theme pipeline).

**Only depart from shadcn** (custom components, ad-hoc styling, non–shadcn libraries) when the **user explicitly asks** for custom styling or a non–shadcn approach. TiddlyWiki-native UI (wikitext, core tags, TW templates) is unchanged by this rule—it applies to **React** surfaces.

### Drag-and-drop tiddler import

`src/TiddlerImportDropzone.tsx` (mounted in `Wiki.tsx`, only while a wiki is open) listens for Tauri's native window drag-drop event (`getCurrentWebview().onDragDropEvent`, `@tauri-apps/api/webview`). This is a whole-window OS-level file drop, not an HTML5 `dataTransfer` listener, so it also catches a tiddler dragged out of a TiddlyWiki open in a real browser tab — browsers hand off a dragged tiddler to the OS as a real (temporary) file, the same mechanism that lets you drag a tiddler onto the desktop to save it. Dropped `.tid` / `.json` paths are filtered by `src/wiki-import.ts`. Because the dropped content is untrusted (a tiddler can carry wikitext macros, embedded scripts, or — via a JSON plugin-shaped export — a `$:/plugins/...` tiddler that runs arbitrary JS the next time the wiki loads), the drop always opens a shadcn `AlertDialog` (`src/components/alert-dialog.tsx`) naming the file(s) before anything is written; only confirming sends them to the shell-level `import_tiddler_files` command (`src/lib/api.ts` → `lib.rs:import_tiddler_files` → `WikiStore::import_file`, `app_core/mod.rs`), which parses each file and writes tiddlers via the same `save_tiddler` path as `tw_put_tiddler`. `import_tiddler_files` is a **shell** command, not a syncadaptor command, so it does not carry the `tw_` prefix. After a successful import, the shell posts `{ type: "tiddly:tiddlers-imported" }` into the iframe so `tiddly-shell.tsx` can call `$tw.syncer.syncFromServer()` and pick up the new tiddlers immediately instead of waiting for the next poll.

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

`reload_from_disk` re-walks `tiddlers/` without touching existing state tiddlers, so external edits (e.g. a text editor writing to the folder) are reflected on the next `getUpdatedTiddlers` poll. The syncer polls every 60 s. When the app window gains focus, `Wiki.tsx` also posts `{ type: "tiddly:window-focused" }` into the iframe, and `tiddly-shell.tsx` calls `$tw.syncer.syncFromServer()` at once.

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

### Recommended layout: first-party plugin (this repo)

First-party plugins are TypeScript/CSS/wikitext you maintain under [`src/wiki/plugins/`](src/wiki/plugins/). They compile into artifacts under **`src/wiki/.generated/template/tiddlers/`** (and then ship inside `public/wiki/index.html` via the TiddlyWiki CLI). Your **opened wiki folder’s** `tiddlers/` on disk is unchanged by this pipeline until the iframe sync adaptor runs—it is **not** the plugin source tree.

```mermaid
flowchart LR
  PluginSrc[src/wiki/plugins]
  WikiTemplate[src/wiki/template]
  VitePlug[vite_plugin_tiddlywiki]
  Generated[src/wiki/generated_template/tiddlers]
  TwCli[TW_CLI_build]
  HtmlOut[public/wiki/index_html]

  PluginSrc --> VitePlug
  WikiTemplate --> VitePlug
  VitePlug --> Generated
  Generated --> TwCli
  TwCli --> HtmlOut
```

In the diagram, `generated_template/tiddlers` means [`src/wiki/.generated/template/tiddlers/`](src/wiki/.generated/template/tiddlers/) (slashes omitted in labels for readability).

#### Directory layout (`src/wiki/plugins/<slug>/`)

| Path | Purpose |
|------------------|---------|
| `index.ts` or `index.tsx` | Typical **standalone** bundled widget entry (examples: [`tiddly-trash`](src/wiki/plugins/tiddly-trash), [`tiddly-graph`](src/wiki/plugins/tiddly-graph), [`tiddly-cmdk`](src/wiki/plugins/tiddly-cmdk)). |
| Supporting `*.ts` | Helpers imported by the entry (for example [`trash-core.ts`](src/wiki/plugins/tiddly-trash/trash-core.ts), [`shared.ts`](src/wiki/plugins/tiddly-graph/shared.ts)). |
| `plugin.info` | Required **only** when emitting a **`generatePluginPack`** JSON plugin (see [`generatePluginPack`](src/build/vite-plugin-tiddlywiki.ts)); metadata becomes the outer tiddler’s header lines; body is `{"tiddlers":{…}}`. |
| `tiddlers/*.tid` | Static inner tiddlers folded into that pack—filters, list titles, bodies of view/edit templates; repo filenames encode `$:/` as `$__` in the basename. |
| `tiddlers/*.css` + sibling `*.meta` | Stylesheet inner tiddlers; CSS can be PostCSS/Tailwind-processed when the pack’s **`tailwindSources`** globs cover those files (see [`tiddly-theme`](src/wiki/template-src/themes/tiddly-theme) and [`tiddly-editor`](src/wiki/plugins/tiddly-editor)). |
| Colocated `*.test.ts` | Unit tests for pure TS next to plugin code. |

Large widget-only plugins may bundle **multiple** entry files from one folder via separate **`generate*Tiddler()`** registrations (same pattern as inbox wiring multiple entries in [`vite-plugin-tiddlywiki.ts`](src/build/vite-plugin-tiddlywiki.ts)).

#### Shared code across plugins

These paths are typical import sources and appear in **`watchTargets`** today: [`src/wiki/plugins/components/`](src/wiki/plugins/components) (**shadcn-style** UI primitives; see **[UI components (shadcn)](#ui-components-shadcn)**), [`src/wiki/plugins/lib/`](src/wiki/plugins/lib), [`shared-utils.ts`](src/wiki/plugins/shared-utils.ts), [`shared-tags.ts`](src/wiki/plugins/shared-tags.ts). Prefer importing (`../shared-utils`, …) over duplicating.

#### Choosing a build pattern

- **Standalone bundled `.tid`** — One esbuild entry → one `[name].tid` under `.generated/template/tiddlers/` with a YAML header naming the canonical JS module title (`$:/plugins/<slug>/<file>.js`) and **`module-type`**. Fits **widgets-heavy** bundles that do not need a multi-tiddler installable plugin shape. Implemented with dedicated **`generate*Tiddler()`** functions (mirror **trash / graph / cmdk / shell** in [`vite-plugin-tiddlywiki.ts`](src/build/vite-plugin-tiddlywiki.ts)). Use **`jsx: "automatic"`** and **`define: { "process.env.NODE_ENV": "\"production\"" }`** when the entry uses React (aligned with cmdk/editor). Non-React widgets can omit JSX options.
- **JSON plugin pack (`generatePluginPack`)** — Reads **`plugin.info`** plus **`tiddlers/`**, optionally merges **`generatedJsTiddlers`** (esbuild bundles) into the **`tiddlers`** map before emitting one **`application/json`** plugin (see **`tiddly-editor`** / theme pack generation in [`vite-plugin-tiddlywiki.ts`](src/build/vite-plugin-tiddlywiki.ts)). Use when you ship **several inner tiddlers** (wikitext, styles, **`$:/tags/*`** registrations) under one TW-native plugin umbrella.
- **Static template `.tid` only** — No bundler entry: drop files under [`src/wiki/template/tiddlers/`](src/wiki/template/tiddlers/). They copy into `.generated/template/` verbatim; suitable for portability without TS.

**Titles and exports** — Outer and inner **`title:`** fields and the **`plugin.info`** **`title`** must match **`$:/plugins/...`** namespacing consistently. On **`module-type: widget`** bundles, **`exports["tag-name"]`** must match **`<$tag-name>`** in wikitext (see **Modules** below).

#### Wiring checklist (every new compiled plugin)

In [`vite-plugin-tiddlywiki.ts`](src/build/vite-plugin-tiddlywiki.ts):

1. **Header / title** — For standalone `.tid` output, add a header descriptor like **`GRAPH_TIDDLER`** / **`CMDK_TIDDLER`** (`title`, **`type`**, **`module-type`**, **`toHeader()`**) so the written header matches **`$:/plugins/...`**; packs take header lines from **`plugin.info`**.
2. **Source path constants** — Point at entry file(s) and any ancillary sources (mirror **`graphSourceFile`**, **`editorSourceDir`**, **`cmdkSourceDir`**).
3. **`watchTargets`** — Add **every directory or glob root** whose edits should invalidate the wiki build (dev rebuild + reload of `/wiki/index.html`).
4. **`buildWiki` `Promise.all`** — Invoke a new **`generateSomething()`** and/or **`generatePluginPack({…})`** with correct **`outputTidPath`**, **`generatedJsTiddlers`**, **`tailwindSources`** as needed.
5. **esbuild** — Default first-party **`format: "cjs"`**, **`platform: "browser"`**; **`external: ["$:/core/modules/widgets/widget.js"]`** whenever you subclass **`require("$:/core/modules/widgets/widget.js").widget`** .

New iframe → Tauri IPC is **optional**—only extend [`src/wiki/bridge.ts`](src/wiki/bridge.ts), [`src/lib/api.ts`](src/lib/api.ts), and Rust **`invoke`** handlers when behavior cannot live in TW; follow **Command naming** for **`tw_*`** vs shell-only APIs.

### Conventions (any portable plugin)

- **Modules** — TW runs CJS-style plugin bodies; `exports["export-name"]` becomes `<$export-name>` / filter operators / etc., per `module-type`.
- **UI** — Extra buttons/toolbars use TW tag conventions (`$:/tags/ViewToolbar`, `$:/tags/PageControls`, …). Shadow overrides: ship a tiddler whose `title:` matches the core shadow you replace (repo template filenames encode `$:/` as `$__` in the basename).
- **Data / IPC** — Plugins may call through the **syncadaptor** (saves go to disk via the bridge) like core does. New **Tauri commands** are only needed if you extend the host; pure TW logic does not require Rust changes.
- **Bridge-first graph behavior** — The graph UI/runtime must call `graph_network` and `graph_node_detail` through `window.__TW_TAURI_BRIDGE__` and **must not** use `$tw.wiki` as a fallback snapshot/detail source. Missing bridge APIs should surface explicit errors.
- **Hooks** — `$tw.hooks.addHook("th-navigating", …)` and friends run in the iframe only; use for cross-cutting story/UI behavior.

### First-party layout + tests

Use **Recommended layout: first-party plugin (this repo)** for where files live (`src/wiki/plugins/<slug>/`), standalone vs **`generatePluginPack`**, and the Vite plugin wiring checklist. After that:

- **[`tests/bundler.test.ts`](tests/bundler.test.ts)** — For standalone widget **`.tid`** outputs under `.generated/template/tiddlers/`, extend **`widgetBundleCases`** so the stripped bundle **`exports`** the expected **`module-type: widget`** keys under the stub **`$tw`**. For **`application/json` plugin packs**, add expectations like **`tiddly-editor`**: parsed **`tiddlers`** entries, **`module-type`**, and critical inner **`title`** fields.
- **Colocated `*.test.ts`** — Prefer for pure helpers and algorithms that should not depend on evaluating the emitted widget bundle.

## Drawings (`tiddly-excalidraw`)

A drawing is a tiddler of type `application/vnd.excalidraw+json`. Its `text` is the Excalidraw scene JSON. The plugin lives in [`src/wiki/plugins/tiddly-excalidraw/`](src/wiki/plugins/tiddly-excalidraw/).

### Storage

`WikiStore` writes a drawing as `<title>.excalidraw` with a `<title>.excalidraw.meta` sidecar ([`app_core/excalidraw.rs`](src-tauri/src/app_core/excalidraw.rs)). The `.excalidraw` file holds only the scene JSON, so other Excalidraw tools can open it. The sidecar holds the other fields. Every wiki format uses this pair:

- Native: in `tiddlers/`.
- Obsidian vault: at the vault root.
- Logseq graph: in `pages/`.

A `.excalidraw` file without a sidecar loads under its file name. `$:/` tiddlers stay `.tid` files.

### Modules

The Vite plugin builds three tiddlers:

| Tiddler | `module-type` | Role |
|---|---|---|
| `$:/plugins/tiddly-excalidraw/excalidraw.js` | `widget` | `<$excalidraw>`: SVG preview, "Edit drawing", `#Title` link clicks. |
| `$:/plugins/tiddly-excalidraw/parser.js` | `parser` | Parses the type into `<$excalidraw>`, so `{{Drawing}}` renders the drawing. |
| `$:/plugins/tiddly-excalidraw/editor.js` | `library` | React, Excalidraw and its CSS. TiddlyWiki runs it only when a drawing first renders. |

The widget and parser stay small and never import `editor-lib.tsx`. [`excalidraw-bundle.ts`](src/build/excalidraw-bundle.ts) trims the library:

- Fonts become `data:` URLs, so the editor works offline and calls no CDN.
- The CJK font Xiaolai (13 MB) points at system fonts instead.
- It stubs Mermaid import, font-subsetting WebAssembly and non-English locales.

`src/build/excalidraw-bundle.test.ts` lists every lazy `import()` in the installed package. An Excalidraw upgrade that adds or renames one fails that test. Stub the new import or add it to `KEPT`.

The widget mounts the full-screen editor on `document.body`, outside the widget tree. Autosave rewrites the drawing tiddler, which re-renders its transclusions and would destroy an editor owned by the widget. The editor saves 800 ms after the last change ([`drawing-session.ts`](src/wiki/plugins/tiddly-excalidraw/drawing-session.ts)).

### Embeds

- Wikitext: `{{Drawing}}` uses the parser.
- Markdown: a line holding only `{{Title}}`, `![[Title]]` or `![[Title.excalidraw]]` is an `embedBlock` node ([`tiddly-editor/markdown-embed.tsx`](src/wiki/plugins/tiddly-editor/markdown-embed.tsx)). It saves back in the syntax it was written in.
- The editor's "Drawing" slash command and toolbar button create a drawing tiddler and insert an embed.

The widget listens to `$tw.wiki` change events itself. The tiddly-editor view does not refresh transcluded widgets.

### Export

`subwiki_export` cannot run Excalidraw. The shell first calls `export_drawing_scenes`, renders each scene with `renderSvg` from the library, and passes the result as `drawingSvgs` (scene text to SVG). The exporter writes the SVG in place of a drawing's JSON and of each embed of it ([`app_core/exports.rs`](src-tauri/src/app_core/exports.rs)). A publisher builds pages the same way.

"Export PNG" and "Export SVG" in the editor menu call `save_drawing_export`, a native Save dialog. The webview ignores `<a download>`.

### Sync

Sync merges `text` as a Loro conflict-free replicated data type (CRDT), which can turn two JSON edits into invalid JSON. `has_whole_value_text` ([`sync/change.rs`](src-tauri/src/sync/change.rs)) makes `application/json` and `*+json` text sync as one value. The later edit wins. A change over the 10 MiB row limit moves its JSON to asset storage as UTF-8 (`text_asset`).

### Search and the graph

Search and the graph read a drawing as its text elements, frame names and a `[[Title]]` for each `#Title` element link. Rust uses `indexable_text` for RAG and the graph. The command palette uses `searchableText` in `excalidraw-core.ts`. Raise `RAG_VERSION` when indexed text changes, so stored search indexes rebuild.

### Tests

- `excalidraw-core.test.ts`, `drawing-session.test.ts`, `drawing-export.test.ts`: scene, link, autosave and export helpers.
- `tests/bundler.test.ts`: module types, font inlining, the size budget and the parser.
- `app_core/excalidraw.rs`, `exports.rs`, `sync/*_tests.rs`, `graph.rs`, `rag.rs`: storage, export, sync and indexing.
- `e2e/tests/14-drawings.spec.ts`: the real app loads, renders, embeds and autosaves a drawing.

jsdom has no canvas, so the vitest screenshots in `scripts/screenshot/` cannot render Excalidraw. Check drawing UI in Chromium against the built `public/wiki/index.html`, or with the e2e suite.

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
