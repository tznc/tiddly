---
description: "Read fields, preserve list values and target the active tiddler from a plugin."
---

# Tiddler data and events

## Reading fields

`currentTiddler` supplies the title in a view template. `$tw.wiki.getTiddler(title)` can return undefined. Use `$tw.wiki.getTiddlerList(title, "tags")` for a title list. In wikitext, `[tag[Reading list]]` matches one multiword tag.

## Updating a field

```text
<$button>
  <$action-setfield $tiddler=<<currentTiddler>> review-status="checked"/>
  Mark checked
</$button>
```

Use on a test note. The action sets one field and leaves the others intact. In JavaScript construct a new `$tw.Tiddler(existing, patch)` and pass it to `$tw.wiki.addTiddler`. Avoid mutating `existing.fields` directly because subscribers depend on change notifications.

## Messages

| Message | Common parameters and effect |
| --- | --- |
| `tm-navigate` | `navigateTo` identifies the destination handled by the navigator |
| `tm-close-tiddler` | `param` identifies the title to close in the story |
| `tm-auto-save-wiki` | Requests an autosave. It does not confirm a completed disk write. |

Widget events bubble through the widget tree. Check the enclosing navigator and [anchor placement](./anchors.md) when an action works in a note but fails in a header. Keep temporary controls under `$:/state/` separate from content intended for export.


## Dates, refresh and hooks

Use `$tw.utils.stringifyDate(new Date())` for a core UTC timestamp. An ISO string for Inbox and a floating task time have [different meanings](../../advanced/dates.md). Use `$tw.utils.stringifyList(titles)` to encode lists. Pass a new Tiddler with a field set to `undefined` to remove that field deliberately.

For [custom widgets](../../authoring/widget.md), recompute attributes and inspect changed titles before calling `refreshSelf()`. A deleted target can appear in the change map while `getTiddler` returns undefined. Render a missing-state message in that case.

| Integration point | Timing | Result |
| --- | --- | --- |
| [Navigator hook](../../authoring/save-hook.md) | Before the navigator adds its proposed saved tiddler | Return a Tiddler for the next handler |
| [Save transform](./modules.md#tiddly-save-transform) | When the adaptor prepares the disk representation | Return complete replacement fields or leave them unchanged |
| [Workflow](../plugins/tiddly-workflows.md) | Host handles a matching save | Actions can write additional notes |

A direct wiki update need not pass through a navigator. Test each editing path you support.

[Built-in plugin API reference](../plugins/index.md)
