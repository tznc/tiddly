---
description: Evaluate an existing TiddlyWiki plugin for Tiddly, preserve shadow titles and replace host-specific integration points.
---

# Port an existing TiddlyWiki plugin

Work on a [backup](../guides/back-up-wiki.md). Start by listing the plugin title, prerequisites, templates it replaces and names it exports. Keep the original package to compare against the result.

## Check the package

1. For a single-file wiki, export the plugin tiddler itself as TiddlyWiki JSON. For a Node.js [plugin folder](https://tiddlywiki.com/#PluginFolders), use the original build process to produce a plugin tiddler. Tiddly does not discover arbitrary plugin directories when opening a folder.
2. Inspect the outer fields and parsed `text.tiddlers` map described in [pack format](../reference/plugin-api/plugin-packs.md). Preserve stable titles for existing dependencies. For a separate fork, update internal references consistently and respect the original license.
3. Identify code that depends on Node.js modules, server routes, a browser saver or filesystem paths. Isolate these features. Keep server-only work in its existing environment. Avoid replacing Tiddly’s storage adaptor.
4. Look for code that loads a library with a `<script>` tag. Tiddly blocks it, so that text in a note cannot run code. Put the library in the pack as a module.
5. Check [widget names](../reference/plugins/index.md) for collisions. Namespace new exports. Replace app-specific selector overrides with [named anchors](./extend-views.md) where possible.

## Adapt a toolbar action

A portable button can live in a tiddler tagged `$:/tags/ViewToolbar`. In that context `currentTiddler` identifies the note. A global header button may have no note context. If the action needs a selected title, keep it inside a view template or [list row](./built-in-actions.md).

## Check the result

[Install and review](../guides/review-plugins.md) the pack in a disposable folder. Compare one ordinary note, one missing target and one note with custom fields. Test reload, disabling and reenabling. If you need public output, inspect the exported copy independently. Document which features require the desktop app when you [distribute the pack](./release.md).
