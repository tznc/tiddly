# Who builds what

One list for all sessions, kept by the main bugfix session. Check it before you start a fix.
Nobody takes work that another session holds. If a fix needs a file that someone else is changing, start from latest main or stack on their branch.

Put your own list in `results/<name>/claims.md` on your results branch and tell the main session. Say which findings you take and which shared files you change.

| Work | Session | Where the list is |
|---|---|---|
| The 79 decided fixes: editor, search, All, Trash, tags, Inbox, calendar, reminders | seven "Tiddly decisions" sessions | `qa-kit/decisions/items.json` here |
| About 100 findings: history, shared dialog/button/popover, dashboard, shell, then the rest of editor, calendar, reminders, Trash | Design review: editor, calendar, shell | `results/design-a/claims.md` on `claude/qa-results-design-a` |
| Outline, Zettelkasten, search rows and calendar pull requests #835 to #848 | Design review: capture, find, think, files | open pull requests |
| Drawings: every remaining finding, also `claude/ux-a-selected-drawing-stays-a-picture` | Drawing fixes | `qa-kit/workflows/drawing-fixes.js` here |
| Flashcards: 36 findings, branches `claude/srs-*` | Preview: Flashcards | its results branch |
| Web browser: 25 findings, branches `claude/browser-*` | Preview: Web browser | `results/browser/claims.md` on `claude/qa-results-browser` |
| Plugin workshop: 25 findings, branches `claude/workshop-*` | Preview: Plugin workshop | `results/workshop/claims.md` on `claude/qa-results-workshop` |
| Performance: 44 findings, branches `claude/perf-*`, also `claude/fix-web-pdf-saves` | Local performance | `results/performance/claims.md` on `claude/qa-results-performance` |
| Collaboration: 27 findings, branches `claude/collab-*` | Preview: Collaboration | `results/collab/claims.md` on `claude/qa-results-collab` |
| Trees: 37 findings, branches `claude/tree-*` | Preview: Trees | `results/tree/claims.md` on `claude/qa-results-tree` |
| Org-mode: 35 branches `claude/org-*` | Preview: Org-mode | `results/org/claims.md` on `claude/qa-results-org` |
| AI Agents: 26 branches `claude/ai-*`, also `claude/fix-ai-wiki-folder-hooks` | Preview: AI Agents | `results/ai/claims.md` on `claude/qa-results-ai` |
| Boards: branches `claude/kanban-*` | Preview: Boards | `results/kanban/claims.md` on `claude/qa-results-kanban` |
| Canvas: 13 branches `claude/canvas-*` | Preview: Canvas | `results/canvas/claims.md` on `claude/qa-results-canvas` |
| Citations: 16 branches `claude/cite-*` | Preview: Citations | `results/cite/claims.md` on `claude/qa-results-cite` |
| Table cells, Markdown text that is saved damaged, Markdown links and pictures that name a note | main session | `claude/editor-table-line-breaks`, `claude/fix-markdown-editor-lost-text`, `claude/fix-markdown-note-links` |
| A note cannot replace the wiki view (security), the app starts when one file cannot be read | Fixes for lost and damaged notes | `claude/fix-note-replaces-wiki-view`, `claude/fix-unreadable-file-startup` |
| How notes open (focused, bottom, top); the lost first click on a Home tile | main session | `claude/note-viewing-style`, `claude/fix-home-tile-click` |

## Shared files where changes meet

- `tiddly-editor/Editor.tsx`, `Toolbar.tsx`, `insert-dialog.tsx`: many branches. Add a small extension in its own file and touch these by a line or two.
- `tiddly-editor/wikitext/inline.ts`, `parseWikitext.ts`, `serializeWikitext.ts`, `markdown-serialize.ts`, `link-relinker.ts`, `note-links.ts`: held by the main session until its three branches are open. Stack on them.
- `components/ui/dialog.tsx`, `button.tsx`, `popover.tsx`: held by Design review: editor, calendar, shell.
- Link clicks: where a web address opens is `src/wiki/plugins/lib/link-clicks.ts` (Preview: Web browser). Mod+click and the Open popover in the editor are `claude/decide-follow-links`. Links that name a note in Markdown are `claude/fix-markdown-note-links`. Links on shapes are the drawing session's.
- `tiddly-shell.tsx`: `claude/note-viewing-style` first.
- One Undo notice for the whole app: `claude/decide-undo-notice` (session "Tiddly decisions: Trash and the Undo notice"). It is open as #863: `showNotice({text, action?})` from `src/wiki/plugins/lib/notice.ts`. Do not make another.

## Order for files that several sessions change

The first in the list starts from main. Each later one waits for the earlier branches and stacks on the last of them that is still open.
A change of a few lines in another part of the file need not wait: rebase when the other one merges.

| File | Order |
|---|---|
| `tiddly-trash/index.ts`, `lib/stash-notes.ts` | `decide-undo-notice`, `decide-trash-*`, design-a keep-1 8 39, `tree-trash`, performance |
| `template-src/core-confirm.ts` | `decide-undo-notice`, `decide-trash-from-edit-mode`, `tree-delete-clone` |
| `tiddly-inbox/index.ts` | `decide-inbox-*`, `tree-card-context`, `org-*`, performance |
| `tiddly-all/all-view.tsx` | #837, #838, `decide-all-*`, `tree-card-context`, performance |
| `tiddly-cmdk` rows | #841, #842, `decide-search-rows` and what stacks on it, `tree-card-context` |
| Tag editor and tag rows | `decide-tag-multi-select`, `tree-tag-chips` |
| `tiddly-calendar/calendar.tsx` | `collab-calendar-edit-merge` (small, first), `decide-event-*` and the rest of the calendar decisions, design-a, performance |
| `tiddly-reminders` | #835, #836, `decide-reminder-*`, design-a, then `collab-reminders-per-note` (storage, same function names) |
| `tiddly-history`, `history.rs` | design-a (keep-10 to 48, diff first), performance (`diff.ts`, `history.rs`), `collab-activity-rename` |
| `template-src/tauri-syncadaptor.ts` | #817, performance `load-guard` and `load-batch`, `org-*` (save callback), `collab-held-change` |
| `app_core/sync.rs` | #812, #813, #814, performance `watcher`, `collab-activity-time` |
| `citation-picker.ts`, `citation-chips.ts` | `cite-picker-*`, design-a editor-25 26 32 43 47 50, performance |
| `tiddly-docs/assemble.ts` | drawings in exports first; `cite-export`, `tree-export`, `org-export-tasks`, `canvas-export`, `kanban-board-embed`: each in its own function, any order |
| `src-tauri/src/graph.rs` | performance `graph`, `kanban-graph-card-links` |
| `link-relinker.ts` | `fix-markdown-note-links`, `org-relink`, drawing links after a rename |
| `components/column-board.tsx` | `org-board-narrow`, then Boards if it needs it |
| `tiddly-dashboard/index.ts` | design-a, `kanban-dashboard-board-tile`, performance |
| A PDF beside another page | `canvas-layout` (canvas), `browser-layout` (browser): one shared rule, whoever is second reuses it |
| `tiddly-ui/widget.tsx` | design-a keep-33, `workshop-*` |
| `tiddly-editor/title-editor.tsx` | design-a editor-29, `tree-rename`, `tree-first-card` |
| `tiddly-editor/tiddlers/SourceNote.tid` | #857, design-a, performance `source-editor` |
| `tiddly-shell.tsx` | `note-viewing-style`, `decide-sidebar-count-agrees`, design-a, performance `shell-scans`, `browser-layout` |
| `tiddly-srs/wiki-cards.ts` | performance `flashcards`, then `srs-*` |

One owner for findings that two reviews share:

- Saving an event keeps what you did not change (design-a calendar-2, Collaboration 57): `claude/collab-calendar-edit-merge`.
- A renamed note keeps its earlier versions (design-a keep-47): design-a. Collaboration only adds its rename record on top.

- An empty macro block (#859): the owner chose option B. It stays and shows a muted "Empty macro". `editor-44` uses the same look.

A migration under `supabase/` is live in production once it is merged. Give it a pull request of its own, and say so in the body.

## For every fix

One branch and one draft pull request, under 500 changed lines, from latest main. Before and after pictures in an artifact, with the options when there was a choice. Open the artifact and check that it shows pictures. A second agent that did not write the change tries to break it. No merges.
