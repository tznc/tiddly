---
description: Model a TiddlyWiki collection with tags, scalar fields and links, and find incomplete records before building views.
---

# Model a collection with fields and tags

In the [field notes fixture](./index.md), a survey has one site, one count and one review state. It can belong to several collections and mention other surveys. Keeping those relationships distinct makes queries easier to change.

| Question | Representation | Selection |
| --- | --- | --- |
| Is this a survey? | `Survey` tag | `[tag[Survey]]` |
| Where was it recorded? | `site` field | `[tag[Survey]field:site[north]]` |
| Has it been checked? | `review` field | `[tag[Survey]field:review[done]]` |
| Which notes does it mention? | Links in the body | `[[Estuary]links[]]` |

## Sort counts as numbers

A field such as `count` usually reaches a filter as text. A text sort places 12 before 3. Use a numeric sort when the values represent quantities.

```text
<$list filter="[tag[Survey]nsort[count]]">
  <$link/> — <$view field="count"/><br/>
</$list>
```

Expect Reed bed (3), Sandbar (7), then Estuary (12). When equal values need deterministic ordering, choose a secondary convention and inspect the resulting list before exporting it.

## Check missing values

Use `[tag[Survey]!has[site]]` to find surveys without a populated site. To distinguish an absent field from a deliberately empty field, use `!has:field[site]`. Check incomplete records before relying on totals.

For multiword tags see [title lists](./lists.md). For field representation see [TiddlerFields](https://tiddlywiki.com/#TiddlerFields).
