---
description: "Add calendar tabs and query event tiddlers by their calendar fields."
title: "Calendar plugin API for TiddlyWiki"
sidebar_label: "Calendar"
---

# Calendar

Add calendar tabs and query event tiddlers by their calendar fields.

**Plugin**  `$:/plugins/tiddly-calendar`

**Documented anchor** · Without Calendar, its tabs disappear. Keep a standalone link to your report for readers without the view.

[Add a Calendar tab and sidebar link](../../authoring/extend-views.md) with a downloadable example pack.

The Events tab lists events from today onwards. An earlier event that still runs is under **Today**. A recurring event stays under its start day, and stays listed unless its rule ended before today. **Show past events** lists the rest. An event that spans days also shows its last day, such as **All day, until Dec 29**.

## calendar-views

Tag a tiddler `$:/tags/tiddly/anchor/calendar-views`. Each contribution adds a tab after Events, ordered by tag order. Drafts are excluded. The tab uses `caption` or the tiddler title and renders the body as block wikitext.

## Event fields

`<$tiddly-calendar-page/>` displays the calendar. **New…**, then **Event** opens its dialog. Events carry the `CalendarEvent` tag. The title supplies the summary and the text supplies the description. If you give an event the name of an existing note, the calendar saves it with a number, such as `Name (2)`, and keeps the note.

**Save** in the Edit event dialog writes only what you changed in the form. Changes made to the event meanwhile stay, as do its tags, note type and other fields. If the event was deleted or renamed meanwhile, the dialog stays open and nothing is saved.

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

## Handle incomplete events

An event without `calendar-start` is skipped. With a start but no end, expect an hour for a timed event or the next day for an all-day event. Set `calendar-all-day` to `yes` or `no` explicitly. A list filtered only by tag can include records the calendar skips.

Widget module in this build — `$:/plugins/tiddly-calendar/calendar.js`.

[Implementation](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-calendar/calendar-core.ts) · [Related tests](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-calendar/calendar-core.test.ts) · [Version and scope](../compatibility.md#version-and-verification)

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
