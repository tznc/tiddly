---
description: "Snooze or archive Inbox items and contribute content above or below the list."
title: "Inbox plugin API for TiddlyWiki"
sidebar_label: "Inbox"
---

# Inbox

Snooze or archive Inbox items and contribute content above or below the list.

<PluginShot slug="tiddly-inbox" />

**Plugin**  `$:/plugins/tiddly-inbox`

**Documented anchors** · Without Inbox, its top and bottom contributions have no placement. Keep triage actions out of the fallback view.

## action-markdone

The action archives the supplied titles, in the Inbox or not, clears `inbox-snooze-until` and removes the titles from the story. The triage code writes the singular `tag` field. Check this separately from the standard `tags` field.

While the [Org preview](./tiddly-org.md) is on, an open task also moves to the first done state. A repeating task advances its dates and opens again, so the action does not archive it. It stays in the Inbox if it was there.

## action-snoozeinbox

Both actions combine `$filter` results with `$tiddler`, remove duplicate titles and skip protected titles. `story` defaults to `$:/StoryList`. Snooze sets `inbox-snooze-until` and closes the selected items. Its optional `until` takes an ISO timestamp. Omitting it advances the local clock by 24 hours. Done and Snooze show a notice with **Undo** for 8 seconds. If they close the last open note from its menu, Inbox opens.

## Views

`tiddly-inbox-manager` and `tiddly-inbox-home-widget` render the view and card. Use [inbox-top and inbox-bottom](../plugin-api/anchors.md) to add content without replacing the manager.

## Example

```text
<$button><$action-snoozeinbox $tiddler=<<currentTiddler>>/>Snooze</$button>
```

Place on an Inbox test note. Clicking the button closes it and sets its snooze time.

## Predict eligibility

An absent or empty `tag` list defaults to Inbox. The separate `tags` list excludes agent tasks, boards, canvases and references. The Inbox also leaves out notes that the app makes, unless `tag` holds `inbox`: notes tagged `Journal`, `CalendarEvent` or `pdf-annotation`, region snapshots (`pdf-annotation-of`), the pictures of [web clips](./tiddly-browser.md) (`web-source`), outline lines still named `Untitled` or `Untitled 2` with no text, the cards of a [tree](./tiddly-tree.md), and `GettingStarted`. The **Tags** button on a row reads and writes `tags`; in `tag` it keeps only the Inbox state, `inbox` or `archive`. The snooze check compares strings against the current ISO timestamp. Use UTC strings from `new Date().toISOString()` consistently to avoid sorting offsets incorrectly.

Widget module in this build — `$:/plugins/tiddly-inbox/inbox.js`.

[Implementation](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-inbox/inbox-core.ts) · [Related tests](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-inbox/inbox-core.test.ts) · [Version and scope](../compatibility.md#version-and-verification)

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
