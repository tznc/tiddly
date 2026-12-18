---
description: "Display links between tiddlers using the app’s graph service."
title: "Graph plugin API for TiddlyWiki"
sidebar_label: "Graph"
---

# Graph

Display links between tiddlers using the app’s graph service.

**Plugin**  `$:/plugins/tiddly-graph`

## Graph view

The view title is `$:/plugins/tiddly-graph/ui/GraphView`. The widget module supplies `tiddly-graph-manager` and `tiddly-graph-page`. Use the view link below to reuse the built-in page. The React page and inspector exports are internal components.

## Runtime dependency

Network and node detail queries need the Tiddly host. The widgets cannot reconstruct the graph from the in-memory wiki if the service is missing. In a standalone export, provide a list of links or backlinks instead. [Canvas](./tiddly-canvas.md) writes edges into source text, so those edges also contribute to backlinks.

## Example

```text
<$link to="$:/plugins/tiddly-graph/ui/GraphView">Open graph</$link>

<$list filter="[<currentTiddler>backlinks[]]"><$link/><br/></$list>
```

The list shows incoming links to the current title. It works independently of graph layout.

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
