---
description: Identify Tiddly shell widgets, the story navigator, journal controls and application-only state when extending TiddlyWiki.
---

# Shell and navigation

The desktop shell registers browser widgets in `$:/plugins/tiddly-shell/widgets`. The [page template](https://github.com/tznc/tiddly/blob/f7c5b1bc166019ce82dc113c51f3eb7d3f9e18d3/src/wiki/template-src/themes/tiddly-theme/tiddlers/PageTemplate.tid) places them around the TiddlyWiki story. These components are internal. Use the extension points below for user-facing controls.

## Shell widgets

| Widget | Responsibility | Extension route |
| --- | --- | --- |
| `tiddly-header` | Top-level controls | Contribute to `header-actions`. |
| `tiddly-sidebar` | View navigation | Add `sidebar-nav` or `sidebar-footer` content. |
| `tiddly-river-header` | Controls above the story | Put a report in a regular tiddler and link to it. |
| `tiddly-inspector` | Context panel | Build a [view template](../../advanced/templates.md) for a selected note. |
| `tiddly-journal-manager` | Pages through journal entries | Use the journal view for navigation. For a custom report, [filter dates](../../advanced/dates.md) in your own list. |

The [agent board, dock and action menu](../plugins/tiddly-ai.md#shell-widgets) register in the same module. The [command palette](../plugins/tiddly-cmdk.md) has its own module. A widget’s visual placement cannot tell you which pack owns its implementation.

## Story and history

The page template uses a navigator with `$:/StoryList` and `$:/HistoryList`. The first tracks open titles. The second tracks navigation and is separate from [saved note versions](../plugins/tiddly-history.md). Use a link or [navigation message](./data-and-events.md#messages) to request a change. Replacing the entire story list can close someone’s working set.

```text
<$link to="Survey index">Open the survey report</$link>
```

With the [sample notebook](../../advanced/index.md) imported, follow the link from a story tiddler and check that Survey index opens. Try the same link in a sidebar contribution. If it fails only in a custom view, check for an enclosing navigator.

## Journal state

The built-in template shows the journal pager when `$:/state/tiddly-ui/journal-mode` contains `yes`. The pager uses `$:/state/tiddly-ui/journal/page` and a page size of 25 in this build. Treat both as internal state. Keep your plugin’s selection in a separate title under `$:/state/`.

See [shell registration](https://github.com/tznc/tiddly/blob/f7c5b1bc166019ce82dc113c51f3eb7d3f9e18d3/src/wiki/template-src/tiddly-shell.tsx) and the [anchor examples](../../authoring/anchor-lab.md).
