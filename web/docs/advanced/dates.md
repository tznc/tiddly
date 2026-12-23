---
description: Distinguish TiddlyWiki timestamps, local task dates and ISO event times when sorting and displaying notes.
---

# Work with dates across plugins

Identify the field format before sorting or applying a timezone conversion. Three values that look like dates can mean different things.

| Value | Interpretation |
| --- | --- |
| `20250115143000000` | Standard TiddlyWiki UTC timestamp, including milliseconds |
| `2025-01-15T14:30` | A local wall-clock time without an offset, as used by [Org-mode](../reference/plugins/tiddly-org.md) |
| `2025-01-15T14:30:00Z` | An ISO instant with an explicit UTC marker |

## Show a note’s last edit

Use this in a saved note with a `modified` field. The [ViewWidget](https://tiddlywiki.com/#ViewWidget) handles presentation.

```text
<$view field="modified" format="date" template="YYYY-0MM-0DD 0hh:0mm"/>
```

Compare the result with the stored timestamp. A local date can fall on a different day near midnight. For a report that must use UTC, prefix the format with `[UTC]`.

## Keep dates comparable

Sort consistently encoded timestamps in a single field. Avoid combining date-only, local and offset-bearing strings in the same chronological sort. For [Calendar](../reference/plugins/tiddly-calendar.md) preserve the all-day flag and the event’s original date range. Test an all-day entry and an event crossing midnight before importing a full calendar.
