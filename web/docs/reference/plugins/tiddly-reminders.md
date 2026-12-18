---
description: "Create a tomorrow-morning reminder linked to a tiddler."
title: "Reminders plugin API for TiddlyWiki"
sidebar_label: "Reminders"
---

# Reminders

Create a tomorrow-morning reminder linked to a tiddler.

**Plugin**  `$:/plugins/tiddly-reminders`

## action-createreminder

Supply `$tiddler` explicitly. The action builds the label `Follow up: <title>` and uses the tomorrow preset relative to the local clock. An empty target is a no-op. The action returns true in either case. Repeated invocations can create additional reminders.

## Manager and storage

`<$tiddly-reminders-manager/>` renders the manager in `$:/plugins/tiddly-reminders/ui/RemindersView`. Use the manager to change a time. The action has no custom time parameter. Treat `$:/plugins/tiddly-reminders/Store` as plugin-managed state.

## Example

```text
<$button><$action-createreminder $tiddler=<<currentTiddler>>/>Follow up tomorrow</$button>
```

Click once in a test note and check Reminders for the linked entry. Remove it there after testing.

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
