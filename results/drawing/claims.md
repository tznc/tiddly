# Drawing fixes: what this session builds

All are built. The pull request of each is in `results.json`.

| Finding | Branch | Shared files |
|---|---|---|
| Outside changes while the editor is open (four edge cases left from #849) | `claude/fix-drawing-outside-changes` | `app_core/excalidraw.rs` (not `write_file`) |
| Links on shapes | `claude/fix-drawing-preview-links` | `app_core/excalidraw.rs` (link parsing) |
| Theme switch while open | `claude/fix-drawing-editor-theme` | |
| Grid is kept | `claude/fix-drawing-grid-is-kept` | |
| SVG export with a non-breaking space | `claude/fix-drawing-svg-export` | |
| Export errors (stacked on the SVG export) | `claude/fix-drawing-export-errors` | |
| `![[Drawing]]` in the read view | `claude/fix-drawing-embeds-in-read-view` | Markdown read view only |
| Drawings in document preview and export | `claude/fix-drawings-in-document-export` | `tiddly-docs` |
| Backlinks from drawings | `claude/fix-drawing-backlinks` | |
| Links after a rename | `claude/fix-drawing-links-after-rename` | `link-relinker.ts` |
| A selected drawing stays a picture | `claude/ux-a-selected-drawing-stays-a-picture` | `transcludeBlock.tsx`, meets #860 |
| Tab order in the drawing editor (stacked on the export errors) | `claude/fix-drawing-editor-tab-order` | |

Not here: every way a table is saved as `[table]` (main session).
