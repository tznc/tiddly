---
description: "Extend the agent board with a header or a column that queries task tiddlers."
title: "AI Agents plugin API for TiddlyWiki"
sidebar_label: "AI Agents"
---

# AI Agents

Extend the agent board with a header or a column that queries task tiddlers.

**Plugin**  `$:/plugins/tiddly-ai`

**Documented anchors** · The board view needs both this plugin and [Boards](./tiddly-board.md). With either one off, tagged contributions have no board placement. A core filter can still list task notes.

## Board contributions

The kanban button in the agent dock opens the board. When Boards is off, tasks that a chat delegates still run, other cards cannot be started, and the dock lists the ones that need your input. When AI Agents is off, no task runs and the dock is hidden.

Use `$:/tags/tiddly/anchor/board-top` for block content above the board. Each top-level element contributed to `$:/tags/tiddly/anchor/board-columns` becomes a column after the built-in columns. Wrap multiple cards in one section.

## Shell widgets

The shell registers `tiddly-agent-board` for the board, `tiddly-agent-dock` for the dock and `tiddly-ai-actions` for the built-in action menu. These are internal view components. Use the tagged contributions above to add a column. The [agent tools](../plugin-api/agent-tools.md) that inspect packs run separately.

## Task data

Tasks carry `$:/tags/AgentTask`. Their `agent-status` is `todo`, `running`, `needs-input`, `done` or `failed`. A card with another value shows under Needs input, and no agent runs it. Answer on a card that needs input, or its row in the dock, opens the chat that owns it or its task chat. When the task chat is gone, for example after a reload, a new one asks the saved question again. Add task does not write over a note. A subagent starts a card by itself only when Add task or a chat's `add_task` call with `delegate` made it since the page loaded. Every other `todo` card without an owner, such as an imported or synced one, a `.tid` file, a card from before a reload or one moved back to Todo, shows a Start button. No field on a note can start a run. At most 3 cards run at once, and the others wait in Todo. Moving, archiving or trashing a running card stops its run. Deleting, clearing or switching its chat marks it `failed`, as does a run that was interrupted. Only Retry runs a failed card again. Use `contains:agent-labels` to match a label in its title list. Board cards expose `data-tiddly-status` for styling. Rendering a column does not start an agent. Terminal access and agent execution depend on the host and installed tools.

## Example

```text
title: $:/plugins/user/review/column
tags: $:/tags/tiddly/anchor/board-columns

<section><h3>Review</h3><$list filter="[tag[$:/tags/AgentTask]contains:agent-labels[review]]"><div><$link/></div></$list></section>
```

This produces one column. Tasks lacking the `review` label stay out of the list.

## Check column membership

Give one task the `agent-labels` value `[[needs review]] review` and another just `[[needs review]]`. Only the first should appear above. A substring search would include both. Use the board anchors for layout and leave execution to the host.

Widget module in this build — `$:/plugins/tiddly-shell/widgets`.

[Implementation](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-ai/board.tsx) · [Related tests](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-ai/board.test.tsx) · [Version and scope](../compatibility.md#version-and-verification)

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
