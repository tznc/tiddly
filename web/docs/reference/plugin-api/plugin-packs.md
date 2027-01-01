---
description: "Package shadow tiddlers as a TiddlyWiki JSON plugin and understand how Tiddly loads overrides."
---

# Plugin pack format

A plugin pack is one tiddler. Use a unique title under `$:/plugins/user/`. Names that start with `tiddly-app-` are reserved for the built-in plugins, and Tiddly refuses to import or save a plugin that uses one. In a `.tid` file, separate headers from the JSON body with a blank line.

```text
title: $:/plugins/user/reading
name: Reading
description: Adds a reading queue to Home
version: 1.0.0
type: application/json
plugin-type: plugin

{"tiddlers":{"$:/plugins/user/reading/card":{"title":"$:/plugins/user/reading/card","tags":"$:/tags/HomeWidget","caption":"Queue","text":"<$list filter='[tag[Reading]]'><$link/><br/></$list>"}}}
```

## Field rules

Each key inside `tiddlers` is the full title of a shadow. Store its fields as a JSON object. A JSON export of the **outer** tiddler instead has a string `text` field containing the serialized body. Dropping the inner map alone loses the plugin metadata.

A real tiddler overrides a matching shadow. `plugin-priority` controls ordering between packs. A high priority such as `100` can replace TiddlyWiki core templates, which also masks later fixes. A pack cannot contain a `$:/plugins/tiddly-app-…` title: those are reserved for the built-in plugins. Prefer [anchors](./anchors.md) for additions.

## Loading

[Review the pack](../../guides/review-plugins.md) after import. Approval applies to its exact content. JavaScript modules load at boot. Changing a pack requires a fresh review and reload. Avoid dependencies on another pack's private files.

[Built-in plugin API reference](../plugins/index.md)
