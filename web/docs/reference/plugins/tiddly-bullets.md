---
description: "Read a nested outline as a collection of tiddlers, one per bullet."
title: "Bullets plugin API for TiddlyWiki"
sidebar_label: "Bullets"
---

# Bullets

Read a nested outline as a collection of tiddlers, one per bullet.

**Plugin**  `$:/plugins/tiddly-bullets`

## tiddly-bullets-outline

`<$tiddly-bullets-outline/>` reads `currentTiddler` for the root. Set the variable in the enclosing widget when embedding another outline. A bullet's title is its identity. Renaming the bullet renames a page.

## Stored fields

`outline-parent` identifies a parent by title. `outline-done` and `outline-collapsed` use `yes` for completed and folded nodes respectively. A collapsed branch still has children. Preserve the parent's list when changing the order.

## Example

```text
<$list filter="[field:outline-parent<currentTiddler>!field:outline-done[yes]]"><$link/><br/></$list>
```

Shows unfinished immediate children of the current note. For separate root and sibling order fields, see [Trees](./tiddly-tree.md).

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
