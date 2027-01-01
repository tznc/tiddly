---
description: "Create a tomorrow-morning reminder linked to a tiddler."
title: "Reminders plugin API for TiddlyWiki"
sidebar_label: "Reminders"
---

# Reminders

Create a tomorrow-morning reminder linked to a tiddler.

<PluginShot slug="tiddly-reminders" />

**Plugin**  `$:/plugins/tiddly-reminders`

**Current build** · Without the manager and creation widget, offer a plain link to the note. Never report a reminder as scheduled from the link alone.

## New reminder

**New…**, then **Reminder** opens the New reminder dialog over the current page. `<$action-new-reminder/>` opens the same dialog.

## action-createreminder

Supply `$tiddler` explicitly. The action builds the label `Follow up: <title>` and uses the tomorrow preset relative to the local clock. An empty target is a no-op. The action returns true in either case. Repeated invocations can create additional reminders.

## Manager and storage

`<$tiddly-reminders-manager/>` renders the manager in `$:/plugins/tiddly-reminders/ui/RemindersView`. Use the manager to change a time. The action has no custom time parameter. Treat `$:/plugins/tiddly-reminders/Store` as plugin-managed state.

## Example

```text
<$button><$action-createreminder $tiddler=<<currentTiddler>>/>Follow up tomorrow</$button>
```

Click once in a test note and check the Reminders tab in Calendar for the linked entry. While the Calendar plugin is off, Reminders has its own sidebar entry. Remove it there after testing.

## Check the local clock

The tomorrow preset chooses 09:00 on the next local calendar day. Near daylight saving changes, adding 24 hours to the current timestamp gives a different result. Bind creation to a deliberate click and verify the time in the manager before scheduling another reminder.

Widget module in this build — `$:/plugins/tiddly-reminders/reminders.js`.

[Implementation](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-reminders/reminders-core.ts) · [Related tests](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-reminders/reminders-core.test.ts) · [Version and scope](../compatibility.md#version-and-verification)

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
