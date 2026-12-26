# Collaboration: what this session builds

The owner asked for every high and medium finding of `results/collab/results.json`, with the recommended option for each decision.
Numbers are places in its `real` list, from 0. Merged already: 2 3 4 5 6 13 (#824, #825, #827).
One branch `claude/collab-<name>` and one draft pull request for each row.

| Name | Findings | Shared files outside tiddly-collab |
|---|---|---|
| held-change | 1 | syncadaptor, editor widget (a few lines), tiddly-shell sync nudge, src-tauri sync text merge |
| viewer-pull (#895, merged), then viewer-readonly (#1173) | 0 | src/sync, sync engine and status, one switch in the editor and note menu |
| commands-async | 43 | sync_commands.rs |
| reminders-per-note | 56 | tiddly-reminders: reminders-core and the store functions in reminders-ui (storage only) |
| activity-time (#1166), then activity-rename | 32 33 34 | app_core/sync.rs, history change types |
| calendar-edit-merge (#894, merged) | 57, design-a calendar-2 | tiddly-calendar/calendar.tsx: what Save in the Edit event dialog writes |
| share-dialog (#897), verify-shown-number (#896, merged), invite-errors (#1178) | 15 19 36 45 59 66 | sync session, supabase.rs, bridge.ts, api.ts |
| web-sharing (#994) | 18 60 | src-tauri/src/web.rs, web-core |
| editing-notice (#993), then drawing-notice (#1174) | 7 8 28 29 46 | tiddly-journal/journal-page.tsx; drawing editor: its title on the overlay and a notice in the top bar |
| sync-panel (#1179), then invite-names | 23 41 42 61 62 | src/sync/SyncPanel.tsx |
| reinvite-server (#1164), reinvite-client (#995) | 58 | a migration alone in the first, sync session in the second |
| invite-names-server (#1163) | 23 | a migration alone |

Not touched: components/ui dialog, button and popover, the Markdown and wikitext serializers, the Undo notice.

Waiting for other sessions: reminders-per-note (after the reminder fixes), activity-rename (after design-a keep-47).
