---
description: "Read a nested outline as a collection of tiddlers, one per bullet."
title: "Bullets plugin API for TiddlyWiki"
sidebar_label: "Bullets"
---

# Bullets

Read a nested outline as a collection of tiddlers, one per bullet.

<PluginShot slug="tiddly-bullets" />

**Plugin**  `$:/plugins/tiddly-bullets`

**Current build** · The underlying notes and child lists remain usable without the outline widget. Read them in list order.

## tiddly-bullets-outline

`<$tiddly-bullets-outline/>` reads `currentTiddler` for the root. Set the variable in the enclosing widget when embedding another outline. A bullet's title is its identity. Renaming the bullet renames a page.

## Stored fields

`outline-parent` identifies a parent by title. `outline-done` and `outline-collapsed` use `yes` for completed and folded nodes respectively. A collapsed branch still has children. Preserve the parent's list when changing the order.

## Example

```text
<$list filter="[field:outline-parent<currentTiddler>!field:outline-done[yes]]"><$link/><br/></$list>
```

Shows unfinished immediate children of the current note. For separate root and sibling order fields, see [Trees](./tiddly-tree.md).

## Diagnose a missing child

Start at the parent and read its `list` in order. The outline follows those entries recursively. Setting only `outline-parent` on a new note leaves it out of that traversal. Check `outline-collapsed` on ancestors before rebuilding lists. Both collapse and completion flags use `yes`.

Widget module in this build — `$:/plugins/tiddly-bullets/bullets.js`.

[Implementation](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-bullets/bullets-core.ts) · [Related tests](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-bullets/bullets-core.test.ts) · [Version and scope](../compatibility.md#version-and-verification)

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
