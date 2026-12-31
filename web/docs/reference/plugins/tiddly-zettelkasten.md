---
description: "Grow short notes into linked ideas: create linked notes, advance their stage and open a random zettel."
title: "Zettelkasten plugin for TiddlyWiki"
sidebar_label: "Zettelkasten"
---

# Zettelkasten

Grow short notes into linked ideas: create linked notes, advance their stage and open a random zettel.

**Plugin**  `$:/plugins/tiddly-zettelkasten`

**Current build** · Without the manager, use `[tag[Zettel]] [has[zettel-id]]` to find existing notes.

## Action widgets

| Name | Inputs and effects |
| --- | --- |
| `action-newzettel` | `$type` defaults to `fleeting`. Creates and opens a note, with its title ready to type. |
| `action-addtozettelkasten` | Pass an existing title in `$tiddler` to add it to the collection. |
| `action-cyclezetteltype` | Advances `note-stage` on `$tiddler` through fleeting, literature, permanent and back to fleeting. |
| `action-randomzettel` | Pass the current title as `$tiddler` to prefer a different note. No navigation occurs without a candidate. |

New and random accept `story`, default `$:/StoryList`. The collection recognizes the `Zettel` tag or a `zettel-id`. Preserve `zettel-source` when editing literature notes.

## Views

`tiddly-zettelkasten-manager` lists the collection. It draws 100 notes at first, and **Show more** adds the next 100. The tabs and their counts cover all notes. `tiddly-zettelkasten-home-widget` provides the compact card.

## Example

```text
<$button><$action-newzettel $type="literature"/>New literature note</$button>
```

Click once and inspect the new note's stage. For PDF-specific note creation see [PDF](./tiddly-pdf.md).

## Check an existing identity

Record `zettel-id` before invoking `action-addtozettelkasten` on a practice note. The action fills in a missing ID and preserves an existing one. Check the resulting `note-stage` too. An unsupported stage falls back to `fleeting`.

Widget module in this build — `$:/plugins/tiddly-zettelkasten/zettelkasten.js`.

[Implementation](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-zettelkasten/index.ts) · [Related tests](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-zettelkasten/zettel-core.test.ts) · [Version and scope](../compatibility.md#version-and-verification)

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
