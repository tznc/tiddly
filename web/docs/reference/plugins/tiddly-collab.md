---
description: "Display sharing and presence controls in builds with a connected collaboration service."
title: "Collaboration plugin API for TiddlyWiki"
sidebar_label: "Collaboration"
---

# Collaboration

Display sharing and presence controls in builds with a connected collaboration service.

**Module namespace**  `$:/plugins/tiddly-collab`

**Host service** · Use a connected sharing session. The presence widgets cannot provide membership checks in a standalone wiki.

For invitations and roles, see [share a private wiki](../../service/share.md).

## Runtime widgets

These ship as a standalone module. Availability depends on the host session. They have no separate Settings pack.

| Widget | Effect |
| --- | --- |
| `<$tiddly-collab-share/>` | Shows sharing controls and opens selected notes through the story |
| `<$tiddly-collab-presence/>` | Displays peer avatars from the host |
| `tiddly-collab-editing` | Reads `tiddler` and resolves a draft to its original title for editing notices |

## Limits

The shell owns the channel and keys. It shares and shows presence only while Collaboration is on and you are signed in. It shows nobody while the connection is down. An editing notice is advisory. Its absence cannot guarantee that the tiddler is safe to overwrite.

## Example

```text
<$tiddly-collab-editing tiddler=<<currentTiddler>>/>
```

Use in a view template. Check with a second connected editor on the same title. With no matching peer there may be no notice.

## Check drafts and presence

Open a saved note on one device and edit it on another. The editing widget uses the draft’s `draft.of` field to match the title seen by the first device. The notice shows in the view and Edit views, and above each day on the Journal page. A page that embeds its own editors marks each one with `data-editing-title`, set to the note that it edits. An open drawing counts as being edited until its editor closes, and the notice shows in the editor's top bar. Checkboxes, radio buttons, search and filter boxes, and system (`$:/`) pages do not count as editing. Keep access decisions in the sharing service even if you display your own presence badge.

Widget module in this build — `$:/plugins/tiddly-collab/collab.js`.

[Implementation](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-collab/index.tsx) · [Related tests](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-collab/presence.test.tsx) · [Version and scope](../compatibility.md#version-and-verification)

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
