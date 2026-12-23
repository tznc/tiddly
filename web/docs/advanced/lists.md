---
description: Preserve multiword tiddler titles in tags and list fields and control the order of a TiddlyWiki reading list.
---

# Preserve multiword titles and order

A TiddlyWiki title list separates entries with spaces. Brackets keep words together. In the [sample notebook](./index.md), the raw tags `Survey [[Field notes]]` mean two tags. A filter uses `[tag[Field notes]]` without another pair of brackets around the operand.

## Keep a deliberate order

Create an extra `.tid` file in your practice wiki using the [source instructions](./index.md). Use this entire file, including the headers.

```text
title: Route
list: Sandbar [[Reed bed]] Estuary

<$list filter="[list[Route]]"><$link/><br/></$list>
```

Open Route. Sandbar appears first. Move `[[Reed bed]]` to the beginning of the field to put that stop first. Applying `sort[title]` to the result would discard your chosen order.

## Read the list from JavaScript

```js
const stops = $tw.wiki.getTiddlerList("Route", "list")
const serialized = $tw.utils.stringifyList(stops)
```

Use the wiki's list parser and serializer at the storage boundary. Plain whitespace splitting turns Reed bed into two names. Check references when renaming a stop, especially when your plugin stores titles inside custom JSON.

See [core list filtering](https://tiddlywiki.com/#list%20Operator) and [fields and tags](./fields.md).
