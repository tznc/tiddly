---
description: "Query a tree by root, identify immediate children and preserve sibling order."
title: "Trees plugin API for TiddlyWiki"
sidebar_label: "Trees"
---

# Trees

Query a tree by root, identify immediate children and preserve sibling order.

**Plugin**  `$:/plugins/tiddly-tree`

**Current build** · Without the tree view, the root and parent fields remain queryable with core filters.

## Structure

A tree is a note tagged `$:/tags/TreeRoot`. Choose **New…**, then **Tree** to make one. Wherever you open it, it shows its board in the river at full width, below any text of its own. `<$tiddly-tree-board tiddler="Thesis"/>` shows the same board inside another note. If no tree has that name, for example after a rename or a move to Trash, it says so instead. Search and All mark each tree with its icon. Export and preview write the cards as one linear document, each card followed by its children.

A card with child cards shows how many it has. On a board narrower than 560 px, the next column shows beside the selected one, and a line above each group of child cards names the parent. Select the line to go to the parent.

| Card field | Meaning |
| --- | --- |
| `tree-root` | Root title shared by all cards in this tree |
| `tree-parent` | Immediate parent title, or root title for a top-level card |
| `tree-order` | Fractional sibling key. Preserve as a string. Trees numbers a group again when no number is left between two cards. |

A card opened as a note shows **Card in** with a link to its tree, and its search row says which tree it is in.

A card shows its text formatted, with links that you can follow and embeds. A task list shows on a card as `[ ]` and `[x]`, not as checkboxes. Click elsewhere on a card to select it, and double-click to edit its text.

A new card is a Markdown note. When you edit a Markdown card, each line break that you type in a paragraph is saved as a hard break (two spaces at the end of the line), so the note view, the note editor and Markdown export keep it. A wikitext card stays as you type it.

Moving a branch between trees requires updating root references throughout the branch. Use the tree UI to maintain those relationships.

Edit a tree's title to rename it: its cards follow. A tree goes to [Trash](./tiddly-trash.md) with its cards, and restoring it brings them back. With Trash off, **Delete** removes the cards too, and the question says how many. **Clone** on a tree or a card copies the cards under it when you save the clone. Restoring an older text of a card from [Version history](./tiddly-history.md) does not move the card.

## Example

```text
<$list filter="[field:tree-root[Thesis]field:tree-parent[Thesis]sort[tree-order]]"><$link/><br/></$list>
```

Lists only top-level Thesis cards. Remove the parent constraint to select all descendants. See also [Bullets](./tiddly-bullets.md).

## Audit a moved branch

After moving a card with children, filter the old and new roots separately. The moved card and its descendants should appear only under the new root. Compare `tree-parent` within that result to check nesting. Numeric sorting can collapse distinct fractional order keys.

Widget module in this build — `$:/plugins/tiddly-tree/tree.js`.

[Implementation](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-tree/tree-core.ts) · [Related tests](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-tree/tree-core.test.ts) · [Version and scope](../compatibility.md#version-and-verification)

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
