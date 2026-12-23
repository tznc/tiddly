---
description: Audit Node.js TiddlyWiki plugins, custom file layouts and server features before switching editors.
---

# Audit a customized Node.js wiki

For a wiki with libraries, custom savers or build scripts, test the *runtime dependencies* separately from the data. Keep the original server available for comparison on its own copy.

## Inventory the original

| Inspect | Record | Test in Tiddly |
| --- | --- | --- |
| `tiddlywiki.info` | Plugins, themes, included wikis and build targets | Verify a representative title from every source |
| Plugin directories | Browser widgets, server modules and external libraries | Check available packs and [portability](../authoring/port-plugin.md) |
| `tiddlers/` | Extensions, nested files, binary sidecars and custom paths | Check the [format reference](../reference/file-formats.md) and inspect one edit |
| Server endpoints | Relative URLs, authentication, external assets | Test offline without the original server |
| Templates | Local shadows, custom filters and global procedures | Compare the same rendered report and [overrides](./shadows.md) |

## Rehearse in isolation

1. Make two [independent copies](../guides/back-up-wiki.md) with writers stopped. Check for absolute paths or included wikis that still reference the original before opening either.
2. Record a baseline of titles and a known query result in the original environment. Select at least one tiddler of each important type.
3. [Open the copied folder](../guides/open-tiddlywiki-folder.md) in Tiddly. Compare the same records, then edit a disposable note. Inspect the changed files.
4. Stop Tiddly and reopen that copy with the original runtime. Check links, field values, binary attachments and the report. A page rendering correctly in memory does not establish that an edit survived on disk.

If a server-only feature is essential, keep the original runtime for that task. Record which features can move and which remain external. Avoid two active writers against the same tree.
