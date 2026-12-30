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

## Pull requests

- Merged: #914, #915, #916, #917, #918, #919, #920, #921, #966, #967, #975, #983, #984, #1015, #1016, #1028, #1029, #1054, #1075, #1080, #1081, #1100, #1101, #1107, #1111, #1129, #1130, #1132, #1133, #1192, #1199, #1200, #1202, #1203, #1204, #1205, #1206, #1207, #1208, #1209, #1242, #1243, #1245, #1246, #1247, #1248, #1249, #1250, #1251, #1252, #1253, #1254, #1255, #1256, #1257, #1301, #1302, #1303, #1304, #1310, #1315, #1316, #1317, #1318, #1319, #1320, #1321, #1326, #1327, #1344, #1345, #1346, #1356, #1377, #1378, #1379, #1380, #1384, #1385, #1386, #1388. Also #1198 and #1201 (CI).
- Open: none
- Not opened yet: none.
