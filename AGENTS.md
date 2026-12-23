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

### Citations (`tiddly-cite`)

The iframe plugin [`src/wiki/plugins/tiddly-cite/`](src/wiki/plugins/tiddly-cite/) parses Pandoc citations (`[@key]`) and asks Rust to format them. Formatting runs in Rust with Weavon (`weavon` crate, citeproc):

- [`cite.rs`](src-tauri/src/cite.rs) formats citations and bibliographies. It holds the five bundled CSL styles from [`src-tauri/styles/`](src-tauri/styles/). The default style is `apa`.
- [`cite_sources.rs`](src-tauri/src/cite_sources.rs) stores the source list of each wiki in SQLite and caches parsed library files. `LibraryCache::references` looks up keys in library files, then Zotero, then the saved CSL JSON copies that the caller passes.
- [`zotero.rs`](src-tauri/src/zotero.rs) calls the Better BibTeX JSON-RPC and CAYW endpoints on `localhost:23119`.

The commands are shell commands, so they carry no `tw_` prefix: `cite_render`, `cite_references`, `cite_styles`, `cite_sources`, `cite_add_source`, `cite_remove_source`, `cite_library`, `zotero_search`, `zotero_cayw`, `zotero_status` and `pick_bibliography_files`.

The plugin keeps one `@key` reference tiddler for each cited source. Its `cite-csl` field is the saved copy that formats citations when Zotero is closed. The editor parts are in `tiddly-editor`: `citation-picker.ts` (`[@` picker) and `citation-chips.ts` (formatted chips). User docs: [`web/docs/reference/plugins/tiddly-cite.md`](web/docs/reference/plugins/tiddly-cite.md).

## Web app on tiddly.app

The Docusaurus site in [`web/`](web/) hosts the web app. There is no separate Vite web build.

- [`web/plugins/app-shell.ts`](web/plugins/app-shell.ts) adds a route for each entry in `APP_ROUTES` ([`src/web/routes.ts`](src/web/routes.ts)) and for `/app/`. Each route renders [`AppShell`](web/src/components/AppShell/index.tsx), which lazy-loads `src/App` through [`src/web/entry.tsx`](src/web/entry.tsx) in the browser only. The plugin aliases `react` to the site's copy, so only one React loads.
- The plugin runs `npm run build:wiki` (wiki iframe → `/app/wiki/index.html`) and `npm run build:app-css` (Tailwind → `/app/app.css`) from the repository root. Only app routes link `app.css`. The script removes Tailwind's cascade layers, so the site's layered CSS cannot override the app.
- No middleware runs on tiddly.app. After the build, the plugin writes Cloudflare Pages `_redirects` (`/settings/*` and `/invite/*` serve their page) and `_headers` (CSP with the pages' inline-script hash, and noindex). The dashboard opens a synced wiki at `/app/?wiki=<owner>/<slug>`. Published wikis are on pub.tiddly.app, served by [`cloudflare/pub-worker`](cloudflare/pub-worker/).
- Plugins pass the same approval gate as on the desktop (`plugin_approvals.rs`). Each wiki keeps its approval key in its own IndexedDB record (`approval` in [`wiki-storage.ts`](src/web/wiki-storage.ts)), apart from the shared device keys.
- Deploy Web builds the wasm core (`src-tauri/web-core`) into `web/build/app/core/` and deploys `web/build`.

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

## Formal verification (LemmaScript, Lean backend)

[LemmaScript](https://github.com/midspiral/LemmaScript) translates `//@`-annotated TypeScript into Lean 4 ([Velvet 2](https://github.com/namin/velvet)), so pure plugin logic can carry machine-checked proofs.

- **Setup** — install [elan](https://github.com/leanprover/elan), then clone the Lean dependencies as siblings of this repo:
  `git clone https://github.com/midspiral/LemmaScript.git ../LemmaScript` and `git clone --branch lemma2 https://github.com/namin/velvet.git ../velvet`. Run `lake exe cache get` once to download prebuilt Mathlib.
- **Run** — `npm run verify` regenerates Lean from every file in `LemmaScript-files.txt` (`npm run verify:gen`), then runs `lake build`. CI runs the same check in `.github/workflows/lemmascript.yml` and fails if a committed generated file is stale.
- **Files** — for `foo.ts` with `//@ lean-module <plugin>-<file>`: `<m>.types.lean` and `<m>.def.lean` are generated (commit them, never edit); `<m>.spec.lean` (ghost definitions, lemmas) and `<m>.proof.lean` (`prove_correct`) are hand-written. Lean module names are global, so always set `//@ lean-module` with a plugin prefix.
- **Add a module** — mark the function `//@ verify`, add the file to `LemmaScript-files.txt` and to the `changes` job's path list in `lemmascript.yml`, and add a `lean_lib` with its `types` / `spec` / `def` / `proof` roots to `lakefile.lean`. Wrap code outside the supported subset (nested `Array.from`, regex, `$tw`) in an `//@ extern` helper rather than verifying it. Do not add `//@ ensures` to an extern unless needed: it becomes a trusted axiom.
- **Lean backend limits (v0.6.22)** — a type with a `Record`/`Map` field fails to build (no `DecidableEq` for `Std.HashMap`); mark such types `//@ skip` and verify only code that does not touch them (see `trash-core.ts`). Velvet checks loop invariants on `break`, so prefer a loop condition over pushing and then breaking (see `columnsForSelection`). `.indexOf()` and object spread of a `Record` are unsupported.
- **Pin** — the `lemmascript@` version in `package.json` and `ls-ref` in the workflow must match, or generated files differ between local runs and CI.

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

### Scripts in the wiki iframe
`$:/plugins/tauri-shim/block-note-scripts.js` adds a Content-Security-Policy before the first note renders, so HTML in a note cannot run a script and reach the bridge. TiddlyWiki modules, `eval` and blob workers still work. A `<script>` element, an inline event handler and `import()` do not, so bundle what you need. Do not add `'self'` to the policy: a note's frame could then load the core and boot its own modules.

### Console logs in iframe context
Syncadaptor logs run inside the iframe. In Chrome DevTools, the top-frame console won't show them. Switch the frame dropdown to the wiki iframe context. Rust-side `eprintln!` goes to the `tauri dev` terminal (stdout).

### SQLite wiki registry
The list of known wikis and the "last opened" pointer live in `~/Library/Application Support/com.tiddly.app/tiddly.db`. Deleting this file resets to onboarding without affecting any wiki content.
