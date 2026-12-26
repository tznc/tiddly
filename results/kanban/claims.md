# Claimed by the Boards session (26 December 2026)

The owner asked this session to fix all high and medium findings of `results/kanban/results.json`, and to use the recommended option for every decision. The one high finding (#815) and the first board text fixes (#816) are merged.

| Branch | Fixes | Files outside `tiddly-board` |
|---|---|---|
| `claude/kanban-markdown-boards` | backslashes in names and card text, indented lists, card links with `( )` | none |
| `claude/kanban-board-embed` | preview and export of a note with a board in it, a missing or non-text target | none |
| `claude/kanban-board-interaction` | Ctrl/Cmd+Z after a drag, the drop line, what Delete column removes | none |
| `claude/kanban-board-controls`, on the one above | Enter with an input method, equal column names, menu keys, a board with no columns | none |
| `claude/kanban-board-add-card`, on the one above | Enter picks what was typed, the new card is in view, notes in Trash | none |
| `claude/kanban-board-style`, on the one above | text size, no `$:/tags/Board` under the title | none: the rule goes in the plugin's own stylesheet, not `app.css` |
| `claude/kanban-graph-card-links` | Markdown links and bracketed titles in the graph | `src-tauri/src/graph.rs`, link extraction only |
| `claude/kanban-missing-note-hint` | "Missing tiddler" in plain words | one new language tiddler |
| `claude/kanban-dashboard-board-tile` | a board in a dashboard tile is a board | a few lines of `tiddly-dashboard/index.ts` |
| `claude/kanban-calendar-rename-links`, on `claude/collab-calendar-edit-merge` | links and cards follow a renamed event | one call in `tiddly-calendar/calendar.tsx` |

`claude/kanban-graph-card-links` moves onto `claude/perf-graph` once that is pushed.

## Left to others

- New boards land in the Inbox: `inbox-no-app-notes` (Inbox and tags) changes that list, and has agreed to include it.
- `link-relinker.ts` is not touched: `claude/fix-markdown-note-links` already follows titles with `( )`.
- No notice of our own: `claude/decide-undo-notice`.
