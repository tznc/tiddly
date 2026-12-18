---
description: "Snooze or archive Inbox items and contribute content above or below the list."
title: "Inbox plugin API for TiddlyWiki"
sidebar_label: "Inbox"
---

# Inbox

Snooze or archive Inbox items and contribute content above or below the list.

**Plugin**  `$:/plugins/tiddly-inbox`

## action-markdone

:::danger[Check the selection first]
If **none** of the supplied titles belongs to the current Inbox, this action falls back to **the entire Inbox**. This includes an empty filter or a stale title. Avoid invoking it automatically from a template or timer.
:::

The action archives eligible items, clears `inbox-snooze-until` and removes the titles from the story. The triage code writes the singular `tag` field. Check this separately from the standard `tags` field.

## action-snoozeinbox

Both actions combine `$filter` results with `$tiddler`, remove duplicate titles and skip protected titles. `story` defaults to `$:/StoryList`. Snooze sets `inbox-snooze-until` and closes the selected items. Its optional `until` takes an ISO timestamp. Omitting it advances the local clock by 24 hours.

## Views

`tiddly-inbox-manager` and `tiddly-inbox-home-widget` render the view and card. Use [inbox-top and inbox-bottom](../plugin-api/anchors.md) to add content without replacing the manager.

## Example

```text
<$button><$action-snoozeinbox $tiddler=<<currentTiddler>>/>Snooze</$button>
```

Place on an Inbox test note. Clicking the button closes it and sets its snooze time.

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
