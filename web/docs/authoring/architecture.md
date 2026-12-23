---
description: Decide when a Tiddly extension should use core wikitext, a named anchor, a shadow override or a JavaScript module.
---

# How Tiddly extensions fit together

A calendar tab illustrates three different responsibilities. A TiddlyWiki filter chooses the notes. A tagged tiddler contains the view. Tiddly’s Calendar plugin finds that tag and creates the tab. Each can change independently.

## Choose a dependency

| Need | Mechanism | Consequence |
| --- | --- | --- |
| Query or update fields | Core [filters](https://tiddlywiki.com/#Filters) and action widgets | Can travel to another TiddlyWiki with the same field conventions |
| Reuse a row template | A [procedure](https://tiddlywiki.com/#Procedure%20Definitions) or transclusion | The destination must include its definition |
| Add controls to the app | [Anchors](../reference/plugin-api/anchors.md) and [theme selectors](../reference/plugin-api/themes.md) | A host view determines placement |
| Change a task or create a reminder | [Built-in actions](./built-in-actions.md) | The owning pack must be enabled |
| Implement new parsing or rendering | [JavaScript modules](../reference/plugin-api/modules.md) | Requires review and a reload |
| Replace a complete template | A matching shadow title | Can mask future fixes to that template |

## Why a customization can disappear

A plugin contributes shadow tiddlers. A regular tiddler with the same title wins. That lets a user customize a template locally, but it also means a corrected shadow can remain hidden after an upgrade. Compare both versions before removing an override. See [ShadowTiddlers](https://tiddlywiki.com/#ShadowTiddlers).

## What code can depend on

The wiki resolves CommonJS imports by module title. A function exported from a React source file may be compiled into another bundle without a separately loadable module. For example, the [command palette](../reference/plugins/tiddly-cmdk.md) shares registrations inside the app. A tagged header action is a better fit when a pack needs a visible button without relying on that registry.

Use [wiki fields and messages](../reference/plugin-api/data-and-events.md) for communication. Native bridge functions and agent tools have different trust and availability requirements. A [published site](../service/publish.md) has no desktop process to serve local history or launch commands.
