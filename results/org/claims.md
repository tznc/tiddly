# Claimed by the Org-mode session (26 December 2026, 19:00 UTC)

The owner asked this session to fix all high and medium findings of results/org/results.json with the recommended options.
Branches: `claude/org-*`, one draft pull request each, stacked only where the same Org file changes.

Left alone: the two date box items (editor-27, design-a session; please also take: the box can open below the window), and
"Finishing or clearing a task gives no Undo" until `claude/decide-undo-notice` is pushed.

| Work | Files outside tiddly-org |
|---|---|
| .org reading and writing: save-text, drawer, created-date, conflict-notice, file-paths, import | src-tauri app_core/org, trash restore path, tauri-syncadaptor.ts, wiki-import.ts, TiddlerImportDropzone.tsx |
| .org view and source editor: large-files, view, render, links, macros-cookies, editor-keys, unsaved-source | leave-wiki.ts |
| Tasks: file-tasks-agenda, file-tasks-board, file-task-actions, draft-fields, mark-done, outline-tasks, agenda-repeats, agenda-today, note-dates, date-values | tiddly-inbox/index.ts, bullets-core.ts (not OutlineView.tsx) |
| Code blocks: run-typing, run-fences, run-dialog, macro-limit | none planned |
| Preview off: off-gates | Editor.tsx, a line or two |
| blank-day-commands | tiddly-editor/org-commands.ts, only runOrgCommand |
| relink, on `claude/fix-markdown-note-links` | link-relinker.ts |
| board-narrow | components/column-board.tsx |
| export-tasks, pdf-quote, new-note, commands | tiddly-docs/assemble.ts, tiddly-pdf/index.tsx, New menu, tiddly-cmdk/index.tsx |

## Draft pull requests

- #914 > #915 > #916: `.org` saving, drawers, creation date. #914 conflicts with #909 in `tauri-syncadaptor.ts`; this session resolves it after #909 merges.
- #919 > #920 > #921: tasks of `.org` files in the Agenda, Today tile and Board
- #917: date values. #918: source editor keys.
- `claude/org-run-typing` waits: it will be rebuilt on #874, which already keeps the editor after a Run.
