---
description: "Display links between tiddlers using the app’s graph service."
title: "Graph plugin API for TiddlyWiki"
sidebar_label: "Graph"
---

# Graph

Display links between tiddlers using the app’s graph service.

<PluginShot slug="tiddly-graph" />

**Plugin**  `$:/plugins/tiddly-graph`

**Host service** · Use the backlink list below when the graph service is unavailable.

## Graph view

The view title is `$:/plugins/tiddly-graph/ui/GraphView`. The widget module supplies `tiddly-graph-manager` and `tiddly-graph-page`. A card of a [tree](./tiddly-tree.md) is joined to its parent card or tree. Use the view link below to reuse the built-in page. The React page and inspector exports are internal components.

## Runtime dependency

Network and node detail queries need the Tiddly host. The widgets cannot reconstruct the graph from the in-memory wiki if the service is missing. In a standalone export, provide a list of links or backlinks instead. [Canvas](./tiddly-canvas.md) writes edges into source text, so those edges also contribute to backlinks.

## Example

```text
<$link to="$:/plugins/tiddly-graph/ui/GraphView">Open graph</$link>

<$list filter="[<currentTiddler>backlinks[]]"><$link/><br/></$list>
```

The list shows incoming links to the current title. It works independently of graph layout.

## Handle navigation

`tiddly-graph-manager` creates an empty container. Use `tiddly-graph-page` for the interactive page. Selecting a destination through the page dispatches `tm-navigate` with the title in `navigateTo`. Check that a navigator handles the event when embedding the page in your own layout.

Widget module in this build — `$:/plugins/tiddly-graph/graph.js`.

[Implementation](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-graph/index.ts) · [Related tests](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-graph/graph.test.ts) · [Version and scope](../compatibility.md#version-and-verification)

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
