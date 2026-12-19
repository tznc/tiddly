---
description: "Add calendar tabs and query event tiddlers by their calendar fields."
title: "Calendar plugin API for TiddlyWiki"
sidebar_label: "Calendar"
---

# Calendar

Add calendar tabs and query event tiddlers by their calendar fields.

**Plugin**  `$:/plugins/tiddly-calendar`

[Add a Calendar tab and sidebar link](../../authoring/extend-views.md) with a downloadable example pack.

## calendar-views

Tag a tiddler `$:/tags/tiddly/anchor/calendar-views`. Each contribution adds a tab after Events, ordered by tag order. Drafts are excluded. The tab uses `caption` or the tiddler title and renders the body as block wikitext.

## Event fields

`<$tiddly-calendar-page/>` displays the calendar. Events carry the `CalendarEvent` tag. The title supplies the summary and the text supplies the description.

| Fields | Meaning |
| --- | --- |
| `calendar-start`, `calendar-end`, `calendar-all-day` | Event time range and all-day flag |
| `calendar-uid`, `calendar-source` | External identity and origin |
| `calendar-rrule`, `calendar-status` | Recurrence rule and event status |
| `calendar-location`, `calendar-organizer` | Place and organizer |

Keep the original UID when editing an imported event. See [file imports](../../guides/import-tiddlers.md) for iCalendar.

## Example

```text
title: $:/plugins/user/reading/calendar-tab
tags: $:/tags/tiddly/anchor/calendar-views
caption: Reading

<$list filter="[tag[Reading]sort[title]]"><$link/><br/></$list>
```

The Reading tab lists every note tagged `Reading` regardless of the selected date. Remove the anchor tag to remove the tab.

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
