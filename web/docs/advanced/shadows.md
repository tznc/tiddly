---
description: Identify local overrides of TiddlyWiki shadow tiddlers and recover changes masked by a plugin update.
---

# Diagnose a shadow override

When a plugin update appears to have no effect, look for an ordinary tiddler with the same title as a packaged shadow. The ordinary copy takes precedence. This allows local customization and can hide upstream fixes.

## Identify overridden titles

Run this in a diagnostic wikitext tiddler on a copy of the wiki. The list includes titles for which both a shadow and a stored tiddler exist.

```text
<$list filter="[all[shadows]is[tiddler]sort[title]]" emptyMessage="No overrides">
  <$link/><br/>
</$list>
```

A local override may be intentional. Compare the installed plugin and version with a clean practice wiki. Check the title and fields of the matching packaged tiddler. A title missing from the diagnostic list can also mean the provider is disabled.

## Recover the packaged version

1. Export the local override and save an independent copy of the wiki.
2. In the practice copy only, remove the ordinary override using the wiki’s tiddler controls. Keep its plugin enabled.
3. Reload and check the view. If the updated shadow appears, reapply just the required customization with a [named anchor](../reference/plugin-api/anchors.md) or [scoped stylesheet](./styles.md).

Avoid bulk removal of system tiddlers. For the precedence rules see [ShadowTiddlers](https://tiddlywiki.com/#ShadowTiddlers).
