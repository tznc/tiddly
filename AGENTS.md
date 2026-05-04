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

`vite.config.ts` registers a plugin that runs before the dev server / build:

1. esbuild compiles `src/wiki/template-src/tauri-syncadaptor.ts` → `src/wiki/.generated/template/tiddlers/tauri-syncadaptor.tid` (a TiddlyWiki plugin tiddler with `type: application/javascript`).
2. The TW CLI (`tiddlywiki`) is run against `src/wiki/.generated/template/` with `--build app`, emitting `public/wiki/index.html`.
3. The built HTML (~125 KB) contains TW core, the syncadaptor, and minimal template tiddlers from `src/wiki/template/tiddlers/`. It does **not** contain user content.

The baked HTML includes a default `$:/StoryList` from TW's own defaults. This gets overwritten by the on-disk `$:/StoryList` on first successful sync.

## Known Pitfalls

### Bridge race (fixed)
Previously `installTauriBridge()` was called in a React `useEffect` and the bridge was injected in `onLoad`. TW boot ran `getStatus` before either fired, so `hasStatus` stayed false and sync was silently disabled for the entire session. Fixed by calling `installTauriBridge()` at module scope in `Wiki.tsx` and injecting into `contentWindow` via a `ref` callback (synchronous, pre-fetch).

### State tiddler seeding (fixed)
`ensure_required_system_tiddlers` was called on every `reload_from_disk`, which rewrote `$:/StoryList` to `[[GettingStarted]]` on every external reload trigger — hiding user tiddlers in the story river. Fixed: seeding now runs only when the folder is empty (`WikiStore::new` empty-folder branch).

### Console logs in iframe context
Syncadaptor logs run inside the iframe. In Chrome DevTools, the top-frame console won't show them. Switch the frame dropdown to the wiki iframe context. Rust-side `eprintln!` goes to the `tauri dev` terminal (stdout).

### SQLite wiki registry
The list of known wikis and the "last opened" pointer live in `~/Library/Application Support/com.tiddly.app/tiddly.db`. Deleting this file resets to onboarding without affecting any wiki content.
