---
description: "Embed the tag picker for a specific tiddler and preserve multiword tags."
title: "Tag editor plugin API for TiddlyWiki"
sidebar_label: "Tag editor"
---

# Tag editor

Embed the tag picker for a specific tiddler and preserve multiword tags.

<PluginShot slug="tiddly-tag-editor" />

**Plugin**  `$:/plugins/tiddly-tag-editor`

**Current build** · A core list can still read the saved tags when the picker is unavailable.

## tiddly-tag-editor

Set `tiddler` to the target title. The picker reads its `tags` field as a TiddlyWiki list and builds choices from `[tags[]]`. Nested entries display a hierarchy while the selected value retains the full path.

## Updates

Changing the selection writes the target's tags. Use an existing test note to check the result. In raw tiddler data, `[[Reading list]] Research` represents two tags. Splitting this value on spaces would create three fragments.

## Example

```text
<$tiddly-tag-editor tiddler=<<currentTiddler>>/>
```

Choose Reading list. Verify membership with `[tag[Reading list]]` in a list widget.

## Check the target and list

With no `tiddler` value the update handler returns without writing. Pass an existing title and choose `Research/Birds`. Test membership using `[tag[Research/Birds]]`. Query the full stored value even when the picker shows only the leaf under Research.

Widget module in this build — `$:/plugins/tiddly-tag-editor/tag-editor.js`.

[Implementation](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-tag-editor/index.tsx) · [Related tests](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/tests/bundler.test.ts) · [Version and scope](../compatibility.md#version-and-verification)

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
