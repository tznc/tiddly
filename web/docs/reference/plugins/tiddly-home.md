---
description: "Add a card to the Home grid with a tagged tiddler. The grid includes both ordinary and shadow tiddlers."
title: "Home plugin API for TiddlyWiki"
sidebar_label: "Home"
---

# Home

Add a card to the Home grid with a tagged tiddler. The grid includes both ordinary and shadow tiddlers.

**Plugin**  `$:/plugins/tiddly-home`

## Card fields

| Field | Value |
| --- | --- |
| `tags` | Include `$:/tags/HomeWidget`. The tag `$:/tags/HomeWidgetHidden` hides a card. |
| `caption` | Card label. An empty caption falls back to the tiddler title. |
| `home-widget-priority` | Numeric, ascending. Missing or nonnumeric values default to 999. Titles break ties. |
| `text` | Wikitext rendered inside the card. |

## Grid widgets

`<$tiddly-home-grid/>` renders the collection. `<$tiddly-notes-home-widget/>` renders the built-in notes tile. To contribute one tile, supply its content in a tiddler. Embedding the grid inside its own card risks recursion.

## Example

```text
title: $:/plugins/user/reading/home
tags: $:/tags/HomeWidget
caption: Reading queue
home-widget-priority: 20

<$list filter="[tag[Reading]sort[title]]"><$link/><br/></$list>
```

Tag a note `Reading` to make it appear in the card. Remove the HomeWidget tag to withdraw the card.

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
