---
description: "Define a workflow with trigger fields and a JSON list of actions that Tiddly runs in order."
title: "Workflows plugin API for TiddlyWiki"
sidebar_label: "Workflows"
---

# Workflows

Define a workflow with trigger fields and a JSON list of actions that Tiddly runs in order.

<PluginShot slug="tiddly-workflows" />

**Plugin**  `$:/plugins/tiddly-workflows`

**Preview feature** · Off by default. Turn on **Workflows** in **Settings → Plugins**, then open **Workflows** in the sidebar. While it is off, enabled workflows do not run.

**Host service** · A workflow definition in a wiki is data. Without the scheduler, use a manual checklist for time-sensitive work.

## Definition

`<$tiddly-workflows-page/>` renders the workflow manager. **New…**, then **Workflow** opens its dialog. The scheduler reads tiddlers tagged `$:/tags/Workflow` with type `application/json`. Set `workflow-enabled` to `yes` or `no`. The UI reads the following `workflow-trigger` values.

| Trigger | Additional fields |
| --- | --- |
| `manual` | No timer. Also the editor fallback for unknown values. |
| `interval` | `workflow-interval-minutes`, positive whole minutes, default 60 |
| `daily` | `workflow-daily-time`, default `09:00` |
| `onSave` | `workflow-onsave-filter` accepts an exact title or `tag:Name`. An empty filter matches nothing. [Build a workflow](../../tutorials/build-a-workflow.md) |

## Action objects

Each entry needs `type` and a target `title`. Use strings for the following additional properties.

| Type | Additional inputs |
| --- | --- |
| `createTiddler` | Optional `text` and `tags` |
| `appendText` | `text` and optional `separator` |
| `setField` | `field` and `value` |
| `addTag` | `tag` |
| `deleteTiddler` | Deletes the target. Do not assume it passes through the Trash widget. |

If the note's text is not valid JSON or holds an unknown `type`, the page says that the steps cannot be read and turns **Edit** off. Fix the text in the note. **Enable** and **Disable** change only `workflow-enabled`.

Use `{{date}}`, `{{time}}` or `{{datetime}}` for date and time substitution. Inspect `workflow-last-run`, `workflow-last-status` and `workflow-last-message` for run results. A standalone HTML export has no Tiddly scheduler.

## Example

```text
title: Label practice note
type: application/json
tags: $:/tags/Workflow
workflow-enabled: no
workflow-trigger: manual

{"actions":[{"type":"addTag","title":"Practice note","tag":"Reviewed"}]}
```

This definition starts disabled. In a test wiki, create Practice note first and review the target before enabling and running it manually. Check for the Reviewed tag.

## Test the trigger boundary

In a practice wiki set an on-save filter to `tag:Survey` and use a separate untagged target for the action. Save a tagged note and check the last-run fields. Save an untagged note and check that the timestamp stays unchanged. The core filter `[tag[Survey]]` would be interpreted as a title here.

Widget module in this build — `$:/plugins/tiddly-workflows/workflows.js`.

[Implementation](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-workflows/shared.ts) · [Related tests](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src-tauri/src/workflows.rs) · [Version and scope](../compatibility.md#version-and-verification)

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
