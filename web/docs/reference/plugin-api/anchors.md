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

Create Reading list first. To remove the link, remove the tag or disable the contributing pack. For a dashboard tile use [HomeWidget](../plugins/tiddly-dashboard.md). A link in any anchor opens its page.


## Note types

Tag a tiddler `$:/tags/tiddly/note-type` to offer a kind of note. The **New…** menu in the header and the [command palette](../plugins/tiddly-cmdk.md) list every kind. A disabled pack's kinds disappear.

| Field | Meaning |
| --- | --- |
| `caption` | Name in the menu. Required. |
| `description` | One line below the name. |
| `icon` | [lucide](https://lucide.dev/icons) icon name, such as `chef-hat`. |
| `order` | Number. Lower comes first; the default is 100. Note is always first. |
| `command` | Command palette label. The default is `New` and the caption. |
| `new-title` | Title of the new tiddler. `{YYYY-0MM-0DD}` becomes today's date. Leave it out to start with an empty title. |
| `new-tags`, `new-text`, `new-<field>` | Every other field of the new tiddler. |
| `if-exists` | `open` opens a tiddler that already has the title, which is then the caption by default. Otherwise the new title gets a number. |
| `focus` | `text` puts the cursor in the body. `none` leaves the cursor to the page that `text` opens. The default is the title. |

```text
title: $:/plugins/user/recipes/note-types/recipe
tags: $:/tags/tiddly/note-type
caption: Recipe
description: Ingredients and steps
icon: chef-hat
new-tags: Recipe
```

A kind that needs more puts [action widgets](https://tiddlywiki.com/#ActionWidgets) in its text. They run only when the user picks the kind, and must create and open the tiddler. `<<noteTitle>>` holds a title that is free to use. System titles are refused and an existing tiddler is never overwritten.

## Verify registration and placement

[Download all eight examples](../../authoring/anchor-lab.md) and inspect a separate inner tiddler for each row. To order several contributions, use the anchor tag tiddler’s `list` field with full titles in [TiddlyWiki list syntax](../../advanced/lists.md). Preserve other authors’ entries. Prefer relative ordering for a pack distributed to other users.

An anchor renders in the host view. Set the target title explicitly for actions. The calendar’s selected date and an Inbox row are not implicit inputs to your contribution. Scope styles with `[data-tiddly-anchor="header-actions"]` or another [named container](./themes.md).

[Built-in plugin API reference](../plugins/index.md)
