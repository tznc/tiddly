# Feature inventory

## Evidence levels

- Registered: listed in the first-party plugin registry as shipped in the wiki build.
- Native surface: corresponding backend command or bridge surface exists; end-to-end availability is unverified.
- Runtime verified: exercised in the application; none in this initial pass.

## Workspace

The desktop shell loads shared app state, prompts for a wiki folder during onboarding, exposes recent wikis and mounts the wiki for the selected workspace. Existing folders can be opened and empty folders provisioned. See [App.tsx](../src/App.tsx), [README](../README.md) and [native commands](../src-tauri/src/lib.rs).

## Registered first-party plugins

The [registry](../src/wiki/plugins/registry.ts) lists 23 plugins. It describes them as JSON plugin packs that can be disabled through Settings. The descriptions below summarize that registry; they are not independent runtime tests.

| Plugin | Capability |
| --- | --- |
| [Home](../src/wiki/plugins/tiddly-home) | Home page and widget grid |
| [Editor](../src/wiki/plugins/tiddly-editor) | Rich text editing |
| [Agents](../src/wiki/plugins/tiddly-ai) | Agent board and AI actions on tiddlers |
| [All tiddlers](../src/wiki/plugins/tiddly-all) | Wiki-wide tiddler list |
| [Bullets](../src/wiki/plugins/tiddly-bullets) | Bullet list outline editing |
| [Canvas](../src/wiki/plugins/tiddly-canvas) | Tiddler canvas beside the story river |
| [Calendar](../src/wiki/plugins/tiddly-calendar) | Calendar view and ICS import |
| [Citations](../src/wiki/plugins/tiddly-cite) | Pandoc citations from BibTeX, CSL-JSON and Zotero |
| [Drawings](../src/wiki/plugins/tiddly-excalidraw) | Excalidraw drawings in tiddlers |
| [Command palette](../src/wiki/plugins/tiddly-cmdk) | Keyboard commands and quick search |
| [Documents](../src/wiki/plugins/tiddly-docs) | Document export including PDF, Word and LaTeX |
| [Graph](../src/wiki/plugins/tiddly-graph) | Links between tiddlers |
| [Version history](../src/wiki/plugins/tiddly-history) | Browse and restore previous versions |
| [Inbox](../src/wiki/plugins/tiddly-inbox) | Inbox, snooze and daily journal |
| [Tasks](../src/wiki/plugins/tiddly-org) | Org-style task states, priorities and repeating dates |
| [PDF](../src/wiki/plugins/tiddly-pdf) | PDF viewing and annotation |
| [Reminders](../src/wiki/plugins/tiddly-reminders) | Tiddler reminders |
| [Flashcards](../src/wiki/plugins/tiddly-srs) | Spaced repetition and cloze cards |
| [Tag editor](../src/wiki/plugins/tiddly-tag-editor) | Inline tag editing |
| [Trash](../src/wiki/plugins/tiddly-trash) | Trash and restore tiddlers |
| [Trees](../src/wiki/plugins/tiddly-tree) | Tiddler hierarchy view |
| [Workflows](../src/wiki/plugins/tiddly-workflows) | Scheduled and on-save workflows |
| [Zettelkasten](../src/wiki/plugins/tiddly-zettelkasten) | Zettelkasten notes and views |

## Native capability surfaces

Evidence: [Rust commands](../src-tauri/src/lib.rs), [typed API](../src/lib/api.ts), [wiki bridge](../src/wiki/bridge.ts) and [Cargo manifest](../src-tauri/Cargo.toml).

| Area | Source-level evidence |
| --- | --- |
| Tiddler persistence | Status, skinny metadata, get, put, delete, rename and reload commands |
| Import | Tiddler file import |
| Subwikis | List, add, rename, configure, switch, delete, move and export |
| Search | Semantic search and RAG index status/reindex |
| Graph | Network, node detail, index status and reindex |
| History | Version list, detail, restore and recent activity |
| AI | Provider/key configuration, hosted models, usage and agent execution bridge |
| Collaboration | Invitation and member methods, identity confirmation and safety number bridge |
| Synchronization | Native sync module and save/delete recording hooks |
| Integrations | Anki deck/card/review/media commands; Zotero search and citation sources |
| Code execution | Babel settings, trust checks/grants, run and run history |
| Terminal | Spawn, write, resize and kill bridge methods |
| Publishing | Tiddler collection, upload and progress commands |
| Plugin management | List, disable, approve, export, catalog and registry commands |
| Export | Calendar ICS, drawing export, annotated PDF and document render/export |

These surfaces are not necessarily registered as standalone plugins or accessible in every build. External services, credentials, settings, feature flags and supported platforms require individual verification.

## Follow-up verification

For each feature, trace UI entry points, command implementation, persisted fields, dependencies, existing tests and failure states. Record observed runtime behavior separately from implementation intent.
