---
description: "Create review cards from inline pairs, definition lists, cloze deletions or whole notes."
title: "Flashcards plugin API for TiddlyWiki"
sidebar_label: "Flashcards"
---

# Flashcards

Create review cards from inline pairs, definition lists, cloze deletions or whole notes.

<PluginShot slug="tiddly-srs" />

**Plugin**  `$:/plugins/tiddly-srs`

**Current build** · Removing the review UI leaves card source text and identity markers. Keep them intact during a temporary migration.

## Card sources

| Input | Result |
| --- | --- |
| `Question :: Answer` | Inline pair. Include whitespace on both sides of `::`. |
| A `; question` line followed by `: answer` lines. Blank lines between them are fine. After a blank line, a `: answer` line with a reviewed `::` or cloze card stays its own card. | Definition card |
| `{{c1::hidden}}` | One card per distinct cloze number on a line. In a note from an Anki import, the answer also shows the lines below. |
| `flashcard` field set to `yes` | Title as question and body as answer |
| An outline line `Question :: Answer`, with no text on its page | Inline pair read from the title |

Cards come only from wikitext, Markdown, Org and plain text notes. Other note types, such as drawings, JSON and code, have no cards.

Code blocks, HTML comments, `<pre>`, `$$$` blocks and headings make no cards. A `::` in inline code or link text does not split a line, but a cloze there makes a card. A line with a reviewed card's `<!--srs:id-->` marker outside a ```` ``` ```` or `~~~` block keeps its cards.

## Anki decks

On desktop, select **Import Anki deck** in the review view, or drop an `.apkg` file on the window. Review progress from Anki is not imported. Cards already in this wiki keep their schedule. The web app cannot import `.apkg` files yet.

## Identity and review

`<$tiddly-srs-review/>` opens the review interface. `<$tiddly-srs-home/>` supplies the Home tile. When only Anki has cards due, the tile says how many and **Start review** opens that Anki deck. A review shows at most 20 new cards a day. When no card is due, both say how many cards come back within the hour and how many new cards wait, and a card that comes back appears when it is due. Decks use `$:/tags/tiddly-srs/Deck`. To edit or delete a deck, select it and open the menu beside it. Deleting a deck keeps its notes and review history. A card can use its note's title and fields, such as `<<currentTiddler>>` and `{{!!capital}}`. A web link on a card opens in your browser, not in place of the app.

The first review of a card in a note replaces the provisional identity of every card line there with a durable ID, in one change. An open draft of the note gets the same markers. The other cards stay new. After you review a cloze card, the other cloze cards of that line wait until the next day. Keep the `<!--srs:id-->` marker on the card's line, or the `srs-id` field of a whole-note or outline-line card, when editing; you can type after the marker. If a new card's question changes or goes away while it waits in the queue, its grade is not saved and the queue reloads. Copying the marker into a new card can conflate schedules.

## Example

```text
The {{c1::Seine}} runs through {{c2::Paris}}.
```

This produces two prompts. Reusing c1 for both blanks would hide them together.

## Preserve review identity

After reviewing an inline card once, edit its answer while keeping the marker. Confirm the card retains its schedule. To make an independent copy, copy only the question and answer. For a whole-note copy omit `srs-id` and let the first review assign a new identity.

Widget module in this build — `$:/plugins/tiddly-srs/review.js`.

Additional bundled modules for inspection — `$:/plugins/tauri-shim/cloze-rule.js` (wikirule) and `$:/plugins/tauri-shim/cloze-markdown.js` (startup, for Markdown notes). They stay on while Flashcards is off and go into published interactive wikis, so notes keep their cloze words. Links and formatting inside a cloze work as in the rest of the note.

[Implementation](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-srs/cards.ts) · [Related tests](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-srs/cards.test.ts) · [Version and scope](../compatibility.md#version-and-verification)

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
