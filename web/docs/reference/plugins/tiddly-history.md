---
description: "Open a tiddler’s saved versions, inspect changes and restore a snapshot."
title: "Version history plugin API for TiddlyWiki"
sidebar_label: "Version history"
---

# Version history

Open a tiddler’s saved versions, inspect changes and restore a snapshot.

**Plugin**  `$:/plugins/tiddly-history`

## tiddly-history-button

Pass `tiddler` explicitly. The button opens a dialog scoped to that title in the current wiki. Entries show Saved or Deleted, time and revision where available. **Preview** shows the selected snapshot. **Changes** compares it to the preceding snapshot.

## Effects and limits

**Restore this version** writes the selected fields as a new save. Opening the dialog alone leaves the tiddler untouched. The history service requires Tiddly and its local database. Copying only the wiki folder to another computer does not copy that history.

## Example

```text
<$tiddly-history-button tiddler=<<currentTiddler>>/>
```

Use in a view template. A title without recorded versions shows **No saved versions yet**. For a missing note, see [recovery](../../guides/restore-tiddlers.md).

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
