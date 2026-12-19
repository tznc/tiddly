---
description: "Insert wikitext into Tiddly’s sidebar, header, Inbox, board and Calendar with tagged tiddlers."
---

# UI anchors

Add `$:/tags/tiddly/anchor/<name>` to an ordinary or shadow tiddler. The body renders at that location in tag order. Use `list-before` or `list-after` with another contribution's title to set relative order. Drafts are excluded.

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

Create Reading list first. To remove the link, remove the tag or disable the contributing pack. For a dashboard tile use [HomeWidget](../plugins/tiddly-home.md). Header contributions can sit outside the story navigator, so test navigation from the actual location.


[Built-in plugin API reference](../plugins/index.md)
