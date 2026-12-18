---
description: "Query a tree by root, identify immediate children and preserve sibling order."
title: "Trees plugin API for TiddlyWiki"
sidebar_label: "Trees"
---

# Trees

Query a tree by root, identify immediate children and preserve sibling order.

**Plugin**  `$:/plugins/tiddly-tree`

## Structure

`<$tiddly-tree-page/>` mounts the view. Roots carry `$:/tags/TreeRoot`. The active title is stored in `$:/state/tiddly-tree/active-root`.

| Card field | Meaning |
| --- | --- |
| `tree-root` | Root title shared by all cards in this tree |
| `tree-parent` | Immediate parent title, or root title for a top-level card |
| `tree-order` | Fractional sibling key. Preserve as a string. |

Moving a branch between trees requires updating root references throughout the branch. Use the tree UI to maintain those relationships.

## Example

```text
<$list filter="[field:tree-root[Thesis]field:tree-parent[Thesis]sort[tree-order]]"><$link/><br/></$list>
```

Lists only top-level Thesis cards. Remove the parent constraint to select all descendants. See also [Bullets](./tiddly-bullets.md).

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
