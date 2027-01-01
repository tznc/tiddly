# Performance fixes: what this session builds

The owner asked this session for all high and medium findings of `results.json`. Branches `claude/perf-<job>`, two at a time.
Finding ids are area plus position in `results.json`.

| Job | Findings | Files | Order |
|---|---|---|---|
| graph | core1 | src-tauri/src/graph.rs | #910 |
| search-binary, then search-write (stacked) | core2 core5 core7 type4 core6 | rag.rs, lib.rs (save and import commands), bench.rs, web.rs | search-binary #925, search-write #1098 |
| load-guard, then load-batch (stacked) | start1 start7 start3 start2 | template-src/tauri-syncadaptor.ts, Journal | load-guard #909, load-batch #1097; meets #817 |
| flashcards | type3 start4 refresh3 | template-src/tiddly-shell.tsx (reviewCount), tiddly-srs/wiki-cards.ts | #1078; meets claude/srs-* |
| lazy-files (on load-batch) | core9 | tauri-syncadaptor.ts, PDF and picture readers | not built: trash, rename and copy would lose the PDF; loading PDFs last gains 0.07 s |
| launch (on search-write) | start6 | app_core/mod.rs open_record_for_window | done by #1360 |
| watcher (on #814) | core3 | app_core/sync.rs | #1393 |
| history-size | core4 | history.rs | #1391 |
| web-saves | core10 | wiki-storage.ts, vfs.rs, web.rs | #1422, #1423 |
| autosave-protect, autosave-delay | type2 refresh5 | tiddly-editor/Editor.tsx, tauri-syncadaptor.ts, leave-wiki.ts | #1418, #1419 |
| long-notes | type7 | tiddly-editor/embed-chips.ts, citation-chips.ts, tiddly-cite/citations.ts | #1429 |
| citations | type8 | tiddly-editor/citation-picker.ts | #1430; meets the #1183 stack |
| editor-serialise | type1 | tiddly-editor/Editor.tsx | waits for the editor work of another session |
| source-editor | type5 | held-text.ts, SourceNote.tid, widgets.tsx | #1424, #1425 |
| shell-scans | type6 refresh4 hunt1 views15 | tiddly-shell.tsx (sidebar, river header, inspector) | #1412; meets #960 |
| palette | hunt2 | tiddly-cmdk/index.tsx, search-entries.ts | #1420 |
| tag-index | hunt3 refresh7 | template-src/tag-index.ts | #1421 |
| all-rows | refresh1 views1 views5 views6 | tiddly-all/all-view.tsx, index.ts | #1405; views1 done by #1131 |
| inbox | refresh2 views3 views4 | tiddly-inbox/index.ts | #1416 |
| bulk-save | hunt4 | tauri-syncadaptor.ts, leave-wiki.ts | #1417 |
| quit-limit | hunt5 | leaving.rs, leave-wiki.ts | #1452, on #1449 |
| dashboard | views8, Home part of views7 | tiddly-dashboard/index.ts, shell-home.ts | #1392 |
| calendar | views9 views10 | tiddly-calendar/calendar.tsx, index.tsx | #1437; meets #898 #954 |
| zettelkasten | views11 | tiddly-zettelkasten/index.ts, zettel-core.ts | #1426 |
| outline | views12 | tiddly-bullets/OutlineView.tsx | #1436, focus #1435; meets #1173 |
| trash | views13 | tiddly-trash/index.ts | #1431 |
| history-diff | views14 | tiddly-history/diff.ts, template-src/draft-merge.ts | #1427 |
| release-build, then shared-react (stacked) | start5 views2 start8 | src/build/vite-plugin-tiddlywiki.ts | start5 and views2 done by #1362; shared-react #1450 |
| has-css | found while hunting | src/build/flatten-group-has.ts, input-group.tsx, tiddly-browser, tiddly-inbox styles | #1451 |
| lost-words | found while hunting | tree cards, board column description | #1462 (tree cards), #1471 (Board columns) |
| dialog-open | found while hunting | overlay-styles.tid, dropdown-menu.tsx, Toolbar.tsx, tiddly-trash | #1461; best with #1451 |
| graph-hover | hunt7 | tiddly-graph/graph-chart.tsx | #1464 |
| drawing-idle | hunt8 | src/build/vite-plugin-tiddlywiki.ts | #1470 |
| search-cache | hunt9 | src-tauri/src/rag.rs | #1475 |
| drawing-saves | hunt10 | src-tauri/src/history.rs | built on claude/perf-drawing-history, waits for the owner |
| reminders | views16 | tiddly-reminders/reminders-ui.tsx | #1476 |
| journal | views17 | tiddly-journal | done by #1451 |
| open-notes | refresh8 type10 | toolbar and view templates | not built |
| save-notice-bar | owner asked | components/notice.tsx, tauri-syncadaptor.ts, bridge.ts | #1491 |
| steady-tests | CI on main | two test files | #1496 |
