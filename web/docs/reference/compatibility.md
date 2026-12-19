---
description: "Check TiddlyWiki folder loading, plugin dependencies, editing and export boundaries before switching to Tiddly."
---

# TiddlyWiki compatibility

Tiddly runs a bundled TiddlyWiki 5 core. Start with the format of your wiki and check each operation you need on a copy. The table describes desktop behavior. Phone storage and exported HTML have different capabilities.

## Input and editing

| Feature | Behavior in Tiddly | Verification |
| --- | --- | --- |
| Node.js folder | Reads supported files below `tiddlers/` | [Open the root](../guides/open-tiddlywiki-folder.md) and inspect one save |
| Single HTML wiki | Transfer selected tiddlers through JSON | [Check dependencies](../guides/single-file-tiddlywiki.md) |
| Custom fields and tags | Available to TiddlyWiki filters | [Test a filter](../tutorials/test-an-existing-wiki.md) |
| Wikitext, macros and templates | Core rendering plus installed modules | [Compare source and output](../guides/edit-wikitext.md) |
| PDF and Markdown | Dedicated handling for file types | [Check storage and import rules](./file-formats.md) |
| External attachments | Paths may depend on the original server or directory | Test relative links offline and after export |

## Plugin compatibility

| Dependency | What to check |
| --- | --- |
| Wikitext, CSS or browser widgets | Package the required shadows, [review the pack](../guides/review-plugins.md) and check its selectors |
| Node.js modules, server routes, filesystem libraries | The embedded wiki cannot supply a Node.js runtime. Keep server-dependent work in the original environment. |
| Plugins listed in `tiddlywiki.info` | Check each dependency in Settings. Opening the directory does not run a Node.js build or discover arbitrary plugin folders. |
| Saver or sync adaptor | Tiddly supplies its own file persistence. Avoid competing writers. |
| Theme or template override | Inspect shadow precedence. Prefer [UI anchors](./plugin-api/anchors.md) for additions. |
| Native service | Test separately in Tiddly and an [HTML export](../guides/export-wiki.md). Local history, agent processes and scheduled workflows require host services. |

See [how Tiddly runs TiddlyWiki](../concepts/tiddly-and-tiddlywiki.md) and the [built-in plugin index](./plugins/index.md). For general syntax, consult [TiddlyWiki](https://tiddlywiki.com/).

## Version and verification

The plugin references describe Tiddly 0.1.0 with TiddlyWiki 5.4.1 at [source revision 6aa7b4f](https://github.com/tznc/tiddly/tree/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce). Each page links to implementation details and related tests for that revision.

- **Core syntax** — The [advanced examples](../advanced/index.md) include automated checks against the Node.js TiddlyWiki engine. It can evaluate filters without the desktop shell.
- **Desktop** — Use [documented anchors](./plugin-api/anchors.md) for contributions. Module titles identify bundled code for inspection. Recheck widget exports and internal JavaScript helpers when upgrading. The linked tests cover individual behaviors or bundle registration.
- **Phone and exported HTML** — Test each integration on the target device or in the exported file. The reference does not establish feature parity. A widget can load while a native service it calls is unavailable.

[Compare read, edit, save and export by platform](./platforms.md) with a reproducible four-note check.
