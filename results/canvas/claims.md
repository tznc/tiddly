# Canvas: who builds what

All open high and medium findings of `results.json`. The numbers are positions in its `real` list. Drafts only.

| Branch | Findings | Stacks on |
|---|---|---|
| `claude/canvas-link-guard` (#810 merged, rest in #1057) | 0, 6, 7, 49 | main |
| `claude/canvas-link-drafts` (#1058) | 27, 50, 51 | link-guard |
| `claude/canvas-names` (#1059) | 5, 28 | link-drafts |
| `claude/canvas-markdown-links` (#1060) | 4 | names |
| `claude/canvas-export` (#1068) | 20 | markdown-links |
| `claude/canvas-import-safety` (#1061) | 2, 3, 44 | main |
| `claude/canvas-import-titles` (#1062) | 54 | import-safety |
| `claude/canvas-pointer` (#1022) | 9, 10, 37, 38, 65 | main |
| `claude/canvas-cards` (#1064) | 16, 18, 36, 66 | pointer |
| `claude/canvas-keyboard` (#1067) | 12, 13, 31 | cards |
| `claude/canvas-undo` | 8 | keyboard (`claude/decide-undo-notice` is merged) |
| `claude/canvas-add-note` | 14 | undo |
| `claude/canvas-layout` (#1023) | 41, 52 | main |

## Shared files

- `tiddly-docs/assemble.ts`: export, only notes tagged `$:/tags/Canvas`.
- `src/canvas-import.ts`, `web/docs/reference/file-formats.md` (the `.canvas` row): import-safety, link-guard.
- `$__plugins_tiddly-canvas_styles.tid`: layout. It also places the PDF beside an open canvas.
- Not touched: the held editor files, `dialog.tsx`, `button.tsx`, `popover.tsx`. No second Undo notice.

Finding 53 (typing replaces an HTML block) is `editor-22` of the design-a session, which claimed it first. Not built here.
