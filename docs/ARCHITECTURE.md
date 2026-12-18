# Architecture

## Runtime boundaries

```mermaid
flowchart TD
  Shell["React / Vite application shell"]
  Wiki["TiddlyWiki 5 iframe and plugins"]
  Bridge["Typed bridge / Tauri IPC"]
  Rust["Rust native services"]
  Files["Wiki folder"]
  DB["SQLite application metadata"]
  Shell --> Wiki
  Shell --> Bridge
  Wiki --> Bridge
  Bridge --> Rust
  Rust --> Files
  Rust --> DB
```

- [App.tsx](../src/App.tsx) retrieves shared app state, handles onboarding and recent wiki selection, and mounts the wiki keyed by the current wiki ID and development rebuild version.
- [Wiki bridge](../src/wiki/bridge.ts) exposes native methods to wiki plugins using the typed [shell API](../src/lib/api.ts).
- [Rust entry point](../src-tauri/src/lib.rs) hosts workspace, persistence, indexing, export, integration and other native commands.
- [Cargo manifest](../src-tauri/Cargo.toml) declares a Rust workspace including web-core, Tauri 2, SQLite, cryptographic and document-processing dependencies. This does not establish web or mobile feature parity.

## Startup and persistence

The current shell calls getSharedAppState, listens for app-state-changed and open-recent-wikis events, and renders onboarding when the desktop has no selected wiki. Selecting a folder calls openDesktopPath; selecting a recent workspace calls openRecentWiki. The wiki is not mounted without a current wiki.

The existing [architecture guidance](../AGENTS.md) describes folder-backed tiddlers, SQLite workspace metadata and the sync adaptor. Native tiddler commands provide metadata listing, full reads, saves, deletes, renames and reloads. The Rust save/delete paths also contain synchronization recording hooks. Exact file naming, alternative storage formats, database schemas, sync conflict semantics and migration behavior need a dedicated implementation review.

## Build pipeline

[The Vite plugin](../src/build/vite-plugin-tiddlywiki.ts) generates wiki artifacts from the static template and registered TypeScript plugin sources. It bundles plugin modules and packs before building the TiddlyWiki HTML. The [plugin registry](../src/wiki/plugins/registry.ts) is shared by the build and shell. See AGENTS.md for detailed plugin authoring conventions.

The [package manifest](../package.json) declares React 18, TypeScript, Vite, Tauri, TiddlyWiki, TipTap, CodeMirror and supporting libraries. It provides these development commands:

| Command | Purpose |
| --- | --- |
| npm ci | Install dependencies |
| npm run dev | Vite development server |
| npm run tauri -- dev | Tauri development runner (not executed in this review) |
| npm run build | TypeScript and Vite build |
| npm run build:web | Web-mode build |
| npm test | Native pretest build plus Vitest |
| npm run test:scripts | Node script and design tests |
| npm run screenshot | CSS preparation and screenshot tests |
| npm run qa:gallery | QA gallery generation |
| npm run lint | ast-grep checks |
| npm run lint:oxlint / npm run lint:eslint | JavaScript/TypeScript lint checks |
| npm run format:check | Formatting check |

Native prerequisites, supported OS versions and release/deployment procedures remain unverified.

## Documentation discrepancies and follow-up

The existing AGENTS.md startup description refers to get_startup_state, whereas current App.tsx uses getSharedAppState and subscribes to shared-state events. Treat current source as authoritative and review the remaining older line-number references and architectural claims before updating that guide.

The plugin registry and native command inventory are not identical: for example collaboration has a build generator and bridge methods but is not listed in the 23-entry first-party registry. Investigate packaging, settings visibility and platform/entitlement behavior before claiming availability.

No runtime execution, test suite run or security audit was performed for this documentation pass.
