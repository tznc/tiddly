---
description: "Extend the agent board with a header or a column that queries task tiddlers."
title: "Agents plugin API for TiddlyWiki"
sidebar_label: "Agents"
---

# Agents

Extend the agent board with a header or a column that queries task tiddlers.

**Plugin**  `$:/plugins/tiddly-ai`

## Board contributions

Use `$:/tags/tiddly/anchor/board-top` for block content above the board. Each top-level element contributed to `$:/tags/tiddly/anchor/board-columns` becomes a column after the built-in columns. Wrap multiple cards in one section.

## Task data

Tasks carry `$:/tags/AgentTask`. Use `contains:agent-labels` to match a label in its title list. Board cards expose `data-tiddly-status` for styling. Rendering a column does not start an agent. Terminal access and agent execution depend on the host and installed tools.

## Example

```text
title: $:/plugins/user/review/column
tags: $:/tags/tiddly/anchor/board-columns

<section><h3>Review</h3><$list filter="[tag[$:/tags/AgentTask]contains:agent-labels[review]]"><div><$link/></div></$list></section>
```

This produces one column. Tasks lacking the `review` label stay out of the list.

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
