---
description: "Read positions from a canvas data tiddler and trace links back to their source notes."
title: "Canvas plugin API for TiddlyWiki"
sidebar_label: "Canvas"
---

# Canvas

Read positions from a canvas data tiddler and trace links back to their source notes.

<PluginShot slug="tiddly-canvas" />

**Plugin**  `$:/plugins/tiddly-canvas`

**Current build** · Without the pane, inspect the layout as JSON and use ordinary backlinks to follow edges.

## Layout and links

Choose **New…**, then **Canvas** to make one. Search and All mark each canvas with its icon. A canvas has tag `$:/tags/Canvas` and type `application/json`. Its text maps member titles to coordinate strings, for example `{"Plan":"12,30","Draft":"-8,20"}`. The filter `[[Thesis map]getindex[Plan]]` returns `12,30` for that layout.

Drawing an edge changes the source note's text. The links live in a `div` with class `tiddly-canvas-links` and a `data-canvas` attribute naming the canvas. In a Markdown note they are a paragraph of Markdown links instead, such as `Canvas links (Board): [Budget](<#Budget>)`; an older `div` there becomes this paragraph when its links next change. Preserve these blocks when rewriting text so backlinks remain intact. An open draft of the source note gets the same change, so saving the draft keeps it. The same applies to the draft of a canvas that you are editing when you add, move, or remove a card. The canvas list leaves out drafts. Renaming a canvas by its title updates the name in them. Renaming a note by its title moves its card on every canvas, also a canvas in Trash, and updates the drawn links that name it. A new canvas does not take a name that a note in Trash or a drawn link still uses. A canvas that comes back from Trash under a new name takes its links along, unless another canvas has the old name.

Only a note of type `text/vnd.tiddlywiki`, `text/x-markdown`, `text/markdown` or no type can be the source of a drawn link, so a PDF or drawing card has no link button. Except in a Markdown note, a link cannot point to a title that holds `[[`, `]]`, `|`, `<` or a line break, or that ends with `]`. Importing a `.canvas` file skips such edges.

Export and the document preview write a canvas as a list of links to its cards, in the order of its data. The drawn links from a card are nested below it.

## tiddly-canvas-pane

`<$tiddly-canvas-pane/>` uses `$:/state/tiddly-canvas/open` for the open canvas title. Empty text means closed. Opening a canvas note from anywhere sets it, and the note itself shows its title and toolbar in the river, not its JSON. The pane consumes a card title from `$:/state/tiddly-canvas/locate`, pans to it and clears the value.

## Keyboard

Arrow keys move the focused card, or pan when the canvas itself has the focus. Hold Shift for larger steps. Escape leaves link mode, then clears the selection.

## Undo

After a card is removed or moved, or a drawn link is removed, a notice offers **Undo**. It takes back that change only: later edits stay. A run of arrow-key moves of one card is one change.

## Example

```text
<$list filter="[[Thesis map]indexes[]]"><$link/><br/></$list>
```

Lists the members of Thesis map. Membership comes from the JSON keys, independently of drawn edges.

## Recover an unreadable canvas

If the layout is not a JSON object, the pane says that the canvas could not be read and writes nothing to it. Choose **Edit note**, copy the original text, then repair it. A single entry without both coordinates has no card, but stays in the text. Restoring only the layout cannot recover edges removed from the source notes.

Widget module in this build — `$:/plugins/tiddly-canvas/canvas.js`.

[Implementation](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-canvas/canvas-core.ts) · [Related tests](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-canvas/canvas-core.test.ts) · [Version and scope](../compatibility.md#version-and-verification)

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
