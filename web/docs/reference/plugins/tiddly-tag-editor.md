---
description: "Embed the tag picker for a specific tiddler and preserve multiword tags."
title: "Tag editor plugin API for TiddlyWiki"
sidebar_label: "Tag editor"
---

# Tag editor

Embed the tag picker for a specific tiddler and preserve multiword tags.

**Plugin**  `$:/plugins/tiddly-tag-editor`

## tiddly-tag-editor

Set `tiddler` to the target title. The picker reads its `tags` field as a TiddlyWiki list and builds choices from `[tags[]]`. Nested entries display a hierarchy while the selected value retains the full path.

## Updates

Changing the selection writes the target's tags. Use an existing test note to check the result. In raw tiddler data, `[[Reading list]] Research` represents two tags. Splitting this value on spaces would create three fragments.

## Example

```text
<$tiddly-tag-editor tiddler=<<currentTiddler>>/>
```

Choose Reading list. Verify membership with `[tag[Reading list]]` in a list widget.

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
