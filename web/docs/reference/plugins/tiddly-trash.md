---
description: "Move notes to Trash, restore them or permanently remove stored copies."
title: "Trash plugin API for TiddlyWiki"
sidebar_label: "Trash"
---

# Trash

Move notes to Trash, restore them or permanently remove stored copies.

<PluginShot slug="tiddly-trash" />

**Plugin**  `$:/plugins/tiddly-trash`

**Current build** · Without the manager, use a backup for recovery. Do not substitute a permanent deletion for the move action.

## Targets

Supply `$tiddler` for one exact title or `$filter` for a selection. The actions combine both inputs and remove duplicates. Inspect a filter in a list before applying it. `action-movetotrash` skips protected titles, and only closes a title that has no note. It shows a notice with **Undo** for 8 seconds. Move and restore also accept `story`, defaulting to `$:/StoryList`.

| Action | Effect |
| --- | --- |
| `action-movetotrash` | Stores a copy in `$:/TiddlyTrash` and removes the live note |
| `action-restorefromtrash` | Reinstates a stored copy. Title collisions can produce a `(from trash)` suffix with a number if needed. |
| `action-deleteforeverfromtrash` | Removes the stored copy from Trash. A live note of the same name stays. Require explicit confirmation in your own UI before invoking this action. |

While Trash is on, the trash can in edit mode also moves a saved note to Trash, together with any unsaved changes. **Undo** and **Restore** bring both back. A dashboard that was the start page becomes the start page again, unless you chose another. A note that was never saved and a system note keep TiddlyWiki's **Delete**.

Trash keeps every deletion. A second note with the same title is stored as `<title> (from trash)`; use that name to restore or delete it. The manager lists it under its own title, and it comes back under that title when the title is free.

A [tree](./tiddly-tree.md) goes to Trash with all its cards, and a card with the cards under it. Restoring the entry brings them back.

## Manager

`<$tiddly-trash-manager/>` lists trashed titles, each with the first words of the note (or its kind, such as PDF or Drawing) and its tags. A tree card also names its tree, and an entry says how many cards went with it. The list draws 100 entries at first, and **Show more** adds the next 100. A ticked row stays drawn, and search and **Empty trash** cover all entries. From 10 notes, **Search trash** filters the list by title and text, the cards of a tree included (the row then names the card that matched), and the buttons on a ticked row act only on the ticked rows it shows. **Restore** there leaves you in Trash and shows a notice with **Open** for 8 seconds. If a card comes back while its tree is still in Trash, the notice offers **Restore tree** instead. Prefer its controls for interactive [recovery](../../guides/restore-tiddlers.md). Deleting a file outside Tiddly bypasses the move action.

If the text of `$:/TiddlyTrash` cannot be read, the next move to Trash first copies it to `$:/TiddlyTrash/damaged/<time>`. The manager lists each copy, with **Open** and **Delete copy**.

## Example

```text
<$button><$action-restorefromtrash $tiddler="Practice note"/>Restore practice note</$button>
```

Use after moving Practice note to Trash. Search for the restored title and check its body.

## Guard the move action

Recheck the requested titles when the button is clicked. If none is eligible, skip the action entirely. For a batch operation show the resolved list for confirmation and test a stale selection in a disposable wiki. The fallback applies to move. Restore and permanent deletion operate on stored copies.

Widget module in this build — `$:/plugins/tiddly-trash/trash.js`.

[Implementation](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-trash/index.ts) · [Related tests](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-trash/trash-core.test.ts) · [Version and scope](../compatibility.md#version-and-verification)

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
