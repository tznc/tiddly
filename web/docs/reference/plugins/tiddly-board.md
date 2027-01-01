---
description: "Organize notes in columns. A board is a note with a heading per column and a link per card."
title: "Boards plugin for TiddlyWiki"
sidebar_label: "Boards"
---

# Boards

A board shows existing notes as cards in columns. The board itself is an ordinary note, so it still reads well where the plugin is off.

<PluginShot slug="tiddly-board" />

**Plugin**  `$:/plugins/tiddly-board`

**Feature preview** · Turn on Boards in Settings, under Plugins.

## Make a board

- Select **New…**, then **Board**.
- To add a column, select **+** beside the last one and type its name.
- To turn a note you already have into a board, add the tag `$:/tags/Board` to it.

## Use a board

- Click a card to open its note.
- Drag a card to move it. On a touch screen, hold the card first.
- With the keyboard, use the arrow keys to go from card to card. Hold Alt and press an arrow key to move the card.
- Select **Add card** and type. Pick a note from the list, or create one with that title.
- To rename, move or delete a column, open the **…** menu beside its name.
- To move a card to another column or take it off the board, open the card's **…** menu.
- To say what a column is for, open its menu and select **Add description**. Press Escape or click elsewhere when you are done.
- To change the board's text yourself, open the note's **…** menu and select **Edit**.
- Select **Undo**, or press Ctrl+Z or Cmd+Z, to take back a change to the board. Tiddly forgets these steps when you reload or close it.

Moving or removing a card never changes its note. **Remove from board** also removes the text after the card's link and the lines nested under it from the board. Deleting a column takes its cards off the board and keeps the notes, but deletes that text and other text in the column.

A dashboard tile that shows one board draws it as a board, so you can move and add cards there.

## Board text

A board has the tag `$:/tags/Board`. Each heading is a column. Each list line that starts with a link is a card:

```text
title: Kitchen
tags: $:/tags/Board

! To do
* [[Buy paint]]
* [[Order wood]] before Friday

! Doing

! Done
* [[Measure walls]]
```

Text after the link shows on the card. Other text stays where it is, above the columns or at the top of its column. Headings at a deeper level than the first one do not start a column, and neither do headings or links in a code block or an HTML comment. Markdown notes work the same way, with `#` headings and `-` lists. There, indented paragraphs under a card belong to the card and move with it.

Cards are ordinary links, so backlinks and the graph include them. When you change a note's title in Tiddly, its cards follow. If the title changes outside Tiddly, the card says **No note yet**.

## tiddly-board widget

`<$tiddly-board tiddler="Kitchen"/>` draws a board inside another tiddler. Without the attribute, it draws the current tiddler. A board does not draw itself again inside its own text, also not through another board. It shows **This board is already shown above.** instead.

In a preview or an export, an embedded board is plain text: a heading for each column and a list of its card titles.

If there is no note with that title, it shows **There is no note called “…”.** with the title in place of the dots. If the note is not wikitext or Markdown, it shows **This note is not a board.**

Each column has `data-tiddly-part="board:column:<name>"` for styling, with the name in lower case and hyphens for spaces.

Widget module in this build — `$:/plugins/tiddly-board/board.js`. The module `$:/plugins/tiddly-board/relinker.js` updates cards when a note's title changes.

[Implementation](https://github.com/tznc/tiddly/blob/ae195d6409c7fc9c7eda5338cce8c9e16c7c57c1/src/wiki/plugins/tiddly-board/board-core.ts) · [Related tests](https://github.com/tznc/tiddly/blob/ae195d6409c7fc9c7eda5338cce8c9e16c7c57c1/src/wiki/plugins/tiddly-board/board-core.test.ts) · [Version and scope](../compatibility.md#version-and-verification)

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
