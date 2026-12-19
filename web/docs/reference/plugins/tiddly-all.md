---
description: "Use the All view to browse notes or reproduce its initial selection in a custom list."
title: "All tiddlers plugin API for TiddlyWiki"
sidebar_label: "All tiddlers"
---

# All tiddlers

Use the All view to browse notes or reproduce its initial selection in a custom list.

**Plugin**  `$:/plugins/tiddly-all`

## tiddly-all-manager

`<$tiddly-all-manager/>` mounts the interactive list in `$:/plugins/tiddly-all/ui/AllView`. The manager reads title, tags, creation time and modification time. It combines live titles with titles known to the syncer and removes duplicates.

## Selection

The live query excludes system tiddlers and drafts. The manager also checks that a tiddler exists and filters protected titles. For a custom projection, use a core list widget with your own filter.

## Example

```text
<$list filter="[all[tiddlers]!is[system]!has[draft.of]sort[title]]"><$link/><br/></$list>
```

This lists live notes alphabetically. It omits the manager's syncer lookup and interactive controls.

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
