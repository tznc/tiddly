---
slug: /advanced/
sidebar_position: 1
description: Use an example TiddlyWiki to build dynamic views, test filters, inspect shadow tiddlers and preserve customizations during migration.
---

# Advanced TiddlyWiki guides

Work through a small field notebook or jump to the technique you need. The examples use ordinary TiddlyWiki 5 wikitext unless a page names a Tiddly plugin.

## Set up the example

<a href="/examples/field-notes.json" download>Download the field notes fixture</a>. Inspect the four records and [import the JSON](../guides/import-tiddlers.md) into an empty desktop practice wiki. Importing matching titles can replace existing content.

Open **Survey index**. You should see Estuary, Reed bed and Sandbar. For the code examples, create a separate wikitext tiddler. To enter source directly, put a `title: Experiment` header, a blank line and the example into `Experiment.tid` under `tiddlers/` with Tiddly closed. Reopen the wiki and search for Experiment.

## Choose a task

| Goal | Guides |
| --- | --- |
| Model notes | [Fields and tags](./fields.md), [title lists](./lists.md), [dates](./dates.md) |
| Query a collection | [Filter runs](./filters.md), [relationships](./relationships.md), [large lists](./performance.md) |
| Create reusable views | [Templates](./templates.md), [procedures](./procedures.md), [current tiddler](./context.md), [interactive dashboard](./dashboard.md) |
| Customize the interface | [Shadow overrides](./shadows.md), [stylesheets](./styles.md), [system configuration](./configuration.md) |
| Move an established wiki | [Node.js migration audit](./migration.md), [compare storage formats](./storage.md) |

The guides assume the original four records. Repeat the import to reset **only those titles** in a disposable copy. Delete the practice wiki’s extra experiment tiddlers separately. For reusable extensions see [plugin authoring](../authoring/index.md).
