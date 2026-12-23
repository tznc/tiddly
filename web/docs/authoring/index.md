---
slug: /authoring/
title: TiddlyWiki plugin authoring guides for Tiddly
description: Build a TiddlyWiki plugin with wikitext, extend Tiddly views, call built-in actions and write JavaScript widgets and filters.
---

# Write plugins for Tiddly

Start with a TiddlyWiki 5 plugin pack. Its inner tiddlers can supply templates, styles, actions and JavaScript modules. Tiddly adds places to display those tiddlers and a review step before imported code runs.

## Build a reading queue

Follow this sequence in a disposable desktop wiki. Each example has a complete `.tid` pack you can inspect before importing.

1. [Package a reading queue](./first-plugin.md) using a filter, a button and a Home card.
2. [Add a Calendar tab and sidebar link](./extend-views.md) that read the same data.
3. [Write a filter operator](./filter-operator.md) and [a live status widget](./widget.md) to extend the queue with JavaScript.

## Integrate with the app

| Goal | Start here |
| --- | --- |
| Change priority, schedule a reminder or edit tags | [Call built-in actions and widgets](./built-in-actions.md) |
| Bring an existing browser or Node.js plugin to Tiddly | [Port a plugin](./port-plugin.md) |
| Diagnose missing widgets, package updates and ship a release | [Test and distribute](./release.md) |
| Look up an exact name, parameter or side effect | [Built-in API catalog](../reference/plugins/index.md) |
| Choose between hooks, shadows and modules | [Extension boundaries](./architecture.md) |

These guides use the [TiddlyWiki manual](https://tiddlywiki.com/) and [developer documentation](https://tiddlywiki.com/dev/) for the core mechanisms. The app-specific details refer to Tiddly’s built-in plugins. Check that each dependency is enabled in **Settings → Plugins** before testing.

## Extend the examples

- [Test all eight anchors](./anchor-lab.md) with a single pack.
- [Write a JavaScript macro](./macro.md) to count books.
- [Register a save hook](./save-hook.md) for one demo title.
- [Change the copy sent to disk](./save-transform.md) with a Tiddly-specific module.
- [Provide a fallback for an optional plugin](./dependencies.md).
- [Look up agent tools](../reference/plugin-api/agent-tools.md) for validation, preview and review.
