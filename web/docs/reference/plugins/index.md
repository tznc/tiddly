---
description: "Find TiddlyWiki widgets, actions, tags and fields by plugin name or symbol in Tiddly."
slug: /reference/plugins/
sidebar_label: Plugin index
---

# Built-in plugin API reference

import PluginIndex from '@site/src/components/PluginIndex';

[Write a plugin](../../authoring/index.md) or [call an existing action](../../authoring/built-in-actions.md). Find a widget, action or field by name. Select a symbol to jump to its definition, or a plugin name to see all its examples.

**For plugin authors** · [UI anchors](../plugin-api/anchors.md) · [Pack format](../plugin-api/plugin-packs.md) · [Modules](../plugin-api/modules.md) · [Data and events](../plugin-api/data-and-events.md) · [Theme hooks](../plugin-api/themes.md) · [Shell](../plugin-api/shell.md) · [Agent tools](../plugin-api/agent-tools.md)

<PluginIndex />

## How to read these entries

Each entry names the pack or standalone module. A built-in pack is titled `$:/plugins/tiddly-app-<name>`, and the tiddlers inside it are titled `$:/plugins/tiddly-app-<name>/…`. No other plugin can use these titles. The labels distinguish documented hooks, upstream features, and behavior observed in the current build. Use the [platform matrix](../platforms.md) for the scope of the checks. For mobile and local HTML exports, assume unverified behavior unless a test result explicitly covers your configuration.

The [anchor tags](../plugin-api/anchors.md) are intended for extensions. The widget names and data formats above describe the current build and can change with the plugin. Try them in a copy of your wiki with the relevant plugin enabled. A missing widget can mean the pack is disabled or absent from an export. Native services require the Tiddly app.

The Settings list covers 27 first-party plugins. This index also includes the Org macro library, upstream Markdown plugin and standalone collaboration module. In wikitext, write widget names with a dollar sign, for example `<$org-cookie/>`. Keep the exact attribute spelling, including any leading dollar sign.

[Build your first Home card](../../tutorials/home-card.md) · [Review an imported plugin](../../guides/review-plugins.md)
