---
description: "Add a card to the Home grid with a tagged tiddler. The grid includes both ordinary and shadow tiddlers."
title: "Dashboard plugin API for TiddlyWiki"
sidebar_label: "Dashboards"
---

# Dashboards

Add a card to the Home grid with a tagged tiddler. The grid includes both ordinary and shadow tiddlers.

<PluginShot slug="tiddly-dashboard" />

**Plugin**  `$:/plugins/tiddly-dashboard`

**Documented card tag** · The grid needs the Dashboards plugin. Transclude the card body in an ordinary tiddler to test its content independently.

## Dashboards

A dashboard is a tiddler with the tag `$:/tags/Dashboard`. Its title is its name, and the sidebar lists it under Home. The text has one `<$tile/>` for each tile:

```text
title: Reading
tags: $:/tags/Dashboard
type: text/vnd.tiddlywiki

<$tiddly-dashboard>
<$tile list="[tag[Book]]" title="To read" size="wide"/>
<$tile note="Weekly plan"/>
<$tile links="[[Reading list]] https://example.com" title="Links"/>
<$tile show="$:/plugins/tiddly-inbox/ui/HomeWidget"/>
</$tiddly-dashboard>
```

| Attribute | Value |
| --- | --- |
| `list` | A filter. The tile lists the first 10 notes that match, and a button shows the rest. |
| `note` | Title of a note to show in full. |
| `links` | Note titles and web addresses, as a TiddlyWiki list. A note that does not exist is shown in grey italics. |
| `show` | Title of a card tiddler, such as one tagged `$:/tags/HomeWidget`. |
| `title` | Tile title. A `note` or `show` tile has a title without it. |
| `size` | `wide` for two columns, `full` for the whole row. |
| `height` | Height in pixels, such as `240`. Longer content scrolls, and a shade shows that there is more below. Without it, the tile is as high as its content. |

To make one in the app, choose **New…**, then **Dashboard**. **New dashboard** in the command palette does the same. The menu on a dashboard renames it, duplicates it, moves it to the Trash, or makes it the page that opens at start. That choice is saved in `$:/DefaultTiddlers`. Home cannot be renamed or deleted. **Reset Home** shows every card again.

**Add tile** offers lists by tag, common lists, single notes, links and plugin cards. Your own tiddlers tagged `$:/tags/Filter` appear with the common lists. A list by tag shows the notes that have all of the tags you pick, or any of them.

**Edit tiles** moves, renames, resizes and removes tiles. Choose a tile's name to change it. An empty name brings back the tile's own name. To change the width and height of a tile, drag its bottom right corner, or focus the corner and press the arrow keys. Double-click the corner to fit the content again. Drag a tile by its handle, or focus the handle and press the arrow keys. **Undo** puts back removed tiles, the last one first, until you choose **Done**. A tile whose note is gone or in Trash also has **Remove tile**. Only the tiles you change are rewritten. Other text in the note stays as you wrote it.

Home is a dashboard that also shows every card tagged `$:/tags/HomeWidget`. Tiles that it lists come first. It is part of the app, so each wiki has it, and opening a wiki writes nothing. An older version of the app shows "Undefined widget" on the other dashboards.

## Card fields

| Field | Value |
| --- | --- |
| `tags` | Include `$:/tags/HomeWidget`. The tag `$:/tags/HomeWidgetHidden` hides a card. |
| `caption` | Card title, and its name in **Add tile**. Without a caption the card has no title, and **Add tile** shows the tiddler title. |
| `tile-page` | Title of the page that the card belongs to. The card title becomes a link to it. If the page does not exist, the title is plain. |
| `home-widget-priority` | Numeric, ascending. Missing or nonnumeric values default to 999. Titles break ties. |
| `text` | Wikitext rendered inside the card. |

Do not repeat the title in `text`. If the content draws its own heading, Home hides a caption that has no `tile-page`.

## Tile styles

Use these classes in the card body to match the built-in cards.

| Class | Use |
| --- | --- |
| `tiddly-tile-text` | Supporting text: smaller and muted. |
| `tiddly-tile-list` | A list. Give each clickable row inside it the class `tiddly-tile-row`. |
| `tiddly-tile-actions` | A row of buttons. Give each button the class `tiddly-tile-action`. |

## Grid widgets

`<$tiddly-dashboard/>` renders the collection (`<$tiddly-home-grid/>` is its earlier name). `<$tiddly-notes-home-widget/>` renders the built-in notes tile. To contribute one tile, supply its content in a tiddler. A dashboard does not draw another dashboard inside it.

## Example

```text
title: $:/plugins/user/reading/home
tags: $:/tags/HomeWidget
caption: Reading queue
home-widget-priority: 20
tile-page: Reading

<$list filter="[tag[Reading]sort[title]]"><$link/><br/></$list>
```

Tag a note `Reading` to make it appear in the card. If a tiddler named `Reading` exists, the card title links to it. Remove the HomeWidget tag to withdraw the card.

## Names from before the rename

This plugin was `$:/plugins/tiddly-home`. These names stay, because saved wikis and other plugins use them, and because an older version of the app may open the same wiki.

| Name | Why it stays |
| --- | --- |
| `$:/plugins/tiddly-home/ui/HomeView` | The Home page. Saved links and the list of open tiddlers point to it. |
| `$:/plugins/tiddly-home/widgets/notes` | The Notes card. Hiding a card saves a copy under this title. |
| `$:/tags/HomeWidget`, `$:/tags/HomeWidgetHidden`, `home-widget-priority` | Other plugins and saved copies use them. |
| `<$tiddly-home-grid/>` | Another name for `<$tiddly-dashboard/>`. |
| `$:/config/Plugins/Disabled/$:/plugins/tiddly-home` | Turns the Dashboards plugin off. Settings writes this title, so an older version obeys it too. |

## Check overrides

Create two cards with the same numeric priority and different titles. Swapping their captions should leave their relative order unchanged. To hide a bundled card, add the hidden tag to a local copy. [Remove the override](../../advanced/shadows.md) to recover the bundled definition.

Widget module in this build — `$:/plugins/tiddly-dashboard/dashboard.js`.

[Implementation](https://github.com/tznc/tiddly/blob/7c238d25ad9c1c6bd1f40b3d38934d7864acdf80/src/wiki/plugins/tiddly-dashboard/index.ts) · [Related tests](https://github.com/tznc/tiddly/blob/7c238d25ad9c1c6bd1f40b3d38934d7864acdf80/tests/bundler.test.ts) · [Version and scope](../compatibility.md#version-and-verification)

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
