---
description: Render many TiddlyWiki records through one reusable template while keeping source notes separate from presentation.
---

# Render notes through a template

Use the [field notes](./index.md). Save this whole file as `Survey row.tid` in the practice folder. The title must match the template name in the next block.

```text
title: Survey row

<$link/> — <$view field="site"/> · <$view field="count"/>
```

## Render a single record

In a separate wikitext tiddler, write `{{Estuary||Survey row}}`. The double bar tells TiddlyWiki to apply Survey row to Estuary. The output should read **Estuary — north · 12**. The template owns the markup and the target supplies the fields.

## Apply it to a selection

```text
<$list filter="[tag[Survey]sort[title]]">
  <$transclude $tiddler="Survey row"/><br/>
</$list>
```

The list sets `currentTiddler` for each row. Change the template once to add `<$view field="review"/>`. Check that all three rows change and the notes themselves are untouched.

If every row shows the same title, inspect [variable scope](./context.md). If markup disappears after a migration, ensure the template tiddler traveled with the data. See [Transclusion with Templates](https://tiddlywiki.com/#Transclusion%20with%20Templates).
