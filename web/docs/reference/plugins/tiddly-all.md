---
description: "Use the All view to browse notes or reproduce its initial selection in a custom list."
title: "All tiddlers plugin API for TiddlyWiki"
sidebar_label: "All tiddlers"
---

# All tiddlers

Use the All view to browse notes or reproduce its initial selection in a custom list.

<PluginShot slug="tiddly-all" />

**Plugin**  `$:/plugins/tiddly-all`

**Current build** · Without the manager, use the live-title filter below. It cannot discover titles known only to the syncer.

## tiddly-all-manager

`<$tiddly-all-manager/>` mounts the interactive list in `$:/plugins/tiddly-all/ui/AllView`. The manager reads title, tags, creation time and modification time. It combines live titles with titles known to the syncer and removes duplicates. Select a title to open the note. Select the arrow before the title to show or hide its preview. A note that matches a [note type](../plugin-api/anchors.md#note-types) shows the icon and name of that type. A [tree](./tiddly-tree.md) card shows its tree and its first words. The title filter, the chosen tags, the sort, the open previews and the scroll position stay when you leave All and come back. A reload or a wiki switch clears them. A chosen tag that no note has any more is dropped.

The list draws 100 notes at first, and **Show more** adds the next 100. The filters, the sort, the count and the export cover all notes, not only the drawn ones.

The tag filters show the eight tags used by the most notes, plus each selected tag. With more than eight tags, **All tags** opens the full list and **Fewer tags** closes it.

**Export these notes** writes one file of each chosen format for every listed note. The button is hidden when the [Documents](./tiddly-docs.md) plugin is off.

## Selection

The live query excludes system tiddlers and drafts. The manager also checks that a tiddler exists and filters protected titles. For a custom projection, use a core list widget with your own filter.

## Example

```text
<$list filter="[all[tiddlers]!is[system]!has[draft.of]sort[title]]"><$link/><br/></$list>
```

This lists live notes alphabetically. It omits the manager's syncer lookup and interactive controls.

## Reproduce a search

The title search ignores case and matches substrings. The note must also carry every selected tag. In the [sample notebook](../../advanced/index.md), selecting Survey and Field notes corresponds to `[tag[Survey]tag[Field notes]]`. Searching for `reed` then leaves Reed bed, even though Estuary mentions it in the body.

Widget module in this build — `$:/plugins/tiddly-all/all.js`.

[Implementation](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-all/all-core.ts) · [Related tests](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-all/all-core.test.ts) · [Version and scope](../compatibility.md#version-and-verification)

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
