---
description: "The bundled TiddlyWiki Markdown plugin renders Markdown notes with selected wikitext rules enabled."
title: "Markdown plugin API for TiddlyWiki"
sidebar_label: "Markdown"
---

# Markdown

The bundled TiddlyWiki Markdown plugin renders Markdown notes with selected wikitext rules enabled.

**Plugin**  `$:/plugins/tiddlywiki/markdown`

## Rendering

The bundled configuration sets `$:/config/markdown/renderWikiText` to `true`. `$:/config/markdown/renderWikiTextPragma` selects rules including wiki links, macro calls, transclusions and Org macros. Check the actual pragma if a construct behaves differently from a wikitext tiddler.

## Storage

The Markdown parser and the [Editor storage transform](./tiddly-editor.md) have different jobs. Rendering a Markdown note does not opt the rest of the wiki into Markdown conversion. A generic Markdown reader may display wiki links literally. See the [upstream Markdown plugin](https://tiddlywiki.com/plugins/tiddlywiki/markdown/).

## Example

```text
title: Trip plan
type: text/x-markdown

## Tickets

See [[Travel receipts]].
```

Check the heading and the link to Travel receipts after reload. Compare the source in your external editor.

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
