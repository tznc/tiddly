---
description: "Open a tiddler’s saved versions, inspect changes and restore a snapshot."
title: "Version history plugin API for TiddlyWiki"
sidebar_label: "Version history"
---

# Version history

Open a tiddler’s saved versions, inspect changes and restore a snapshot.

**Plugin**  `$:/plugins/tiddly-history`

**Host service** · Without the local database, use an independent folder backup or Git snapshot for recovery.

## tiddly-history-button

Pass `tiddler` explicitly. The button opens a dialog scoped to that title in the current wiki. Entries show Saved or Deleted, the time, and one line on what changed from the version before. **Preview** shows the selected snapshot. **Changes** compares it to the preceding snapshot and scrolls to the first change. A picture version shows the picture. A drawing or PDF version shows one sentence; restore it to see it. These three have no **Changes**.

## Effects and limits

**Restore this version** writes the selected fields as a new save. Opening the dialog alone leaves the tiddler untouched. Tiddly keeps the 10 newest versions of a note. A drawing saves at each pause, so it also keeps up to three older versions, each the last one before a stop of 10 minutes or more. When you rename a note in Tiddly, its versions move to the new title, up to the same limits. The history service requires Tiddly and its local database. Copying only the wiki folder to another computer does not copy that history.

## Example

```text
<$tiddly-history-button tiddler=<<currentTiddler>>/>
```

Use in a view template. A title without recorded versions shows **No saved versions yet**. For a missing note, see [recovery](../../guides/restore-tiddlers.md).

## Verify restoration

Save two different bodies under the same title, then open the second save in Changes. Compare it with the nearest earlier snapshot. Restore the first version in a practice wiki and reopen the dialog. The restored text should appear as a new save with the second version still available.

Widget module in this build — `$:/plugins/tiddly-history/history.js`.

[Implementation](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-history/history.tsx) · [Related tests](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-history/history.test.ts) · [Version and scope](../compatibility.md#version-and-verification)

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
