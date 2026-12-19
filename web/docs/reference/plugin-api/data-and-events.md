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


[Built-in plugin API reference](../plugins/index.md)
