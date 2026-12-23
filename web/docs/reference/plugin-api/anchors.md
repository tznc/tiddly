---
description: "Insert wikitext into Tiddly’s sidebar, header, Inbox, board and Calendar with tagged tiddlers."
---

# UI anchors

Add `$:/tags/tiddly/anchor/<name>` to an ordinary or shadow tiddler. The body renders at that location in tag order. Use `list-before` or `list-after` with another contribution's title to set relative order. Drafts are excluded.

## Anchor names

| Name | Placement | Content |
| --- | --- | --- |
| `sidebar-nav` | Below built-in navigation | Inline links |
| `sidebar-footer` | Above Trash and Settings | Inline |
| `header-actions` | Before view controls and search | Inline buttons |
| `inbox-top` | Above the [Inbox](../plugins/tiddly-inbox.md) list | Block |
| `inbox-bottom` | Below the Inbox list | Block |
| `board-top` | Above the [agent board](../plugins/tiddly-ai.md) | Block |
| `board-columns` | After built-in columns | One top-level element per column |
| `calendar-views` | After Events in [Calendar](../plugins/tiddly-calendar.md) | Block per tab, label from `caption` |

## Sidebar link

```text
title: $:/plugins/user/reading/nav
tags: $:/tags/tiddly/anchor/sidebar-nav

<$link to="Reading list" class="tiddly-nav-item">Reading list</$link>
```

Create Reading list first. To remove the link, remove the tag or disable the contributing pack. For a dashboard tile use [HomeWidget](../plugins/tiddly-dashboard.md). Header contributions can sit outside the story navigator, so test navigation from the actual location.


## Verify registration and placement

[Download all eight examples](../../authoring/anchor-lab.md) and inspect a separate inner tiddler for each row. To order several contributions, use the anchor tag tiddler’s `list` field with full titles in [TiddlyWiki list syntax](../../advanced/lists.md). Preserve other authors’ entries. Prefer relative ordering for a pack distributed to other users.

An anchor renders in the host view. Set the target title explicitly for actions. The calendar’s selected date and an Inbox row are not implicit inputs to your contribution. Scope styles with `[data-tiddly-anchor="header-actions"]` or another [named container](./themes.md).

[Built-in plugin API reference](../plugins/index.md)
