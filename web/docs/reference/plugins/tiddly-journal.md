---
description: "Open the journal page and set the title, tags and text of new daily entries."
title: "Journal plugin API for TiddlyWiki"
sidebar_label: "Journal"
---

# Journal

Open the journal page and set the title, tags and text of new daily entries.

<PluginShot slug="tiddly-journal" />

**Plugin**  `$:/plugins/tiddly-journal`

An entry is an ordinary tiddler. If you turn Journal off, its page and sidebar entry disappear and your entries stay.

## Views

`<$tiddly-journal-page/>` displays today's entry and the earlier days, newest first. The widget also answers to its earlier name, `tiddly-journal-manager`.

Link to `$:/plugins/tiddly-journal/ui/JournalView` to open the page. The earlier title `$:/plugins/tiddly-inbox/ui/JournalView` opens it too.

## Month calendar

The calendar beside the entries marks each day as written or missed. A missed day is a past day without an entry, counted from your first entry on. Pick a written day to go to it. Pick a missed day to write its entry, which gets that day's title and `created` date. Weeks start on Monday.

A line below the calendar shows your days in a row and your written days this month. Today does not end the streak while it is still empty.

## Entry titles

Tiddly uses TiddlyWiki's own journal settings.

| Tiddler | Sets | Default |
| --- | --- | --- |
| `$:/config/NewJournal/Title` | Title, as a [date format](../../advanced/dates.md) | `DDth MMM YYYY` |
| `$:/config/NewJournal/Tags` | Tags of a new entry | `Journal` |
| `$:/config/NewJournal/Text` | First text of a new entry | None |

Tiddly reads the day of an entry from its title, in local time. It also reads the titles of Obsidian daily notes (`2026-12-23`) and Logseq journal pages (`Dec 23rd, 2026`). If you have not set a title format, a new entry uses the format of most of your entries.

A tiddler with a journal tag and any other title belongs to the day it was created. One day can show more than one tiddler.

## Example

```text
title: $:/config/NewJournal/Title

YYYY-0MM-0DD
```

Tomorrow's entry gets a title such as `2026-12-24`.

## Empty days

Opening the page does not save a tiddler. Tiddly saves today's entry when you type in it.

Widget module in this build — `$:/plugins/tiddly-journal/journal.js`.

[Implementation](https://github.com/tznc/tiddly/blob/25e1bd019cec9d0ff2a6b2a6dfa38e39470747e1/src/wiki/plugins/tiddly-journal/journal-core.ts) · [Related tests](https://github.com/tznc/tiddly/blob/25e1bd019cec9d0ff2a6b2a6dfa38e39470747e1/src/wiki/plugins/tiddly-journal/journal-core.test.ts) · [Version and scope](../compatibility.md#version-and-verification)

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
