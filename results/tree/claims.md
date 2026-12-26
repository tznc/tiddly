# Trees: what this session builds

All 37 high and medium findings of `results.json` (30 confirmed, 7 to be reproduced first). Low findings are not taken.
Branches `claude/tree-<name>`, one draft pull request each. All start from main, except the stack
`card-safety` <- `card-text` <- `card-render`.

| Branch | Fixes | Files outside `tiddly-tree` |
|---|---|---|
| card-safety | typed text lost on reload, on delete and with Markdown storage; delete without a question | none |
| card-text | line breaks of a card survive outside the board | none planned; serializers are not changed |
| card-render | cards show formatted text; editor grows with the text | none planned |
| scroll-toolbar | error box when leaving; Move up twice deletes; scrollbars | none |
| structure | order numbers, parent in Trash, reused titles, drafts on the board | none |
| child-hint, a11y, embed-missing | child count, phone columns, keyboard and screen reader, missing tree | none |
| remove-page | removes the Trees page that nothing opens | `template/tiddlers/$__plugins_tiddly-tree_ui_TreeView.tid`, docs |
| export | a tree exports as a nested list | `tiddly-docs/assemble.ts` |
| rename | a rename in edit mode keeps the cards | `tiddly-editor/title-editor.tsx` or a new relinker module; not `link-relinker.ts` |
| first-card | first click and focus after naming a tree | `tiddly-editor/title-editor.tsx` |
| delete-clone | Delete and Clone take the cards along | `template-src/core-confirm.ts`, `lib/tree-family.ts` |
| card-context | "in <tree>" on Inbox, All and search rows | row rendering in `tiddly-inbox`, `tiddly-all`, `tiddly-cmdk` |
| tag-chips | hides `$:/tags/TreeRoot` | tag row template, tag editor chips |
| trash | rows, counts and restore of trees and cards | `tiddly-trash/index.ts`, `lib/stash-notes.ts` |
| vault-titles | Obsidian vault keeps titles with `/` or `:` | `src-tauri/src/app_core/obsidian.rs` |
| history-restore | restoring text does not move the card | `src-tauri/src/lib.rs` (`history_restore_version`) |

Not touched: `Editor.tsx`, `Toolbar.tsx`, `insert-dialog.tsx`, the wikitext and Markdown serializers, `link-relinker.ts`,
`note-links.ts`, `components/ui/dialog.tsx`, `button.tsx`, `popover.tsx`, and the Undo notice.
