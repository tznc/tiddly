---
description: "Move notes to Trash, restore them or permanently remove stored copies."
title: "Trash plugin API for TiddlyWiki"
sidebar_label: "Trash"
---

# Trash

Move notes to Trash, restore them or permanently remove stored copies.

**Plugin**  `$:/plugins/tiddly-trash`

## Targets

Supply `$tiddler` for one exact title or `$filter` for a selection. The actions combine both inputs and remove duplicates. Inspect a filter in a list before applying it. Move and restore also accept `story`, defaulting to `$:/StoryList`.

| Action | Effect |
| --- | --- |
| `action-movetotrash` | Stores a copy in `$:/TiddlyTrash` and removes the live note |
| `action-restorefromtrash` | Reinstates a stored copy. Title collisions can produce a `(from trash)` suffix with a number if needed. |
| `action-deleteforeverfromtrash` | Removes the stored copy from Trash. Require explicit confirmation in your own UI before invoking this action. |

## Manager

`<$tiddly-trash-manager/>` lists trashed titles. Prefer its controls for interactive [recovery](../../guides/restore-tiddlers.md). Deleting a file outside Tiddly bypasses the move action.

## Example

```text
<$button><$action-restorefromtrash $tiddler="Practice note"/>Restore practice note</$button>
```

Use after moving Practice note to Trash. Search for the restored title and check its body.

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
