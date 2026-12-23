---
description: "The bundled TiddlyWiki Markdown plugin renders Markdown notes with selected wikitext rules enabled."
title: "Markdown plugin API for TiddlyWiki"
sidebar_label: "Markdown"
---

# Markdown

The bundled TiddlyWiki Markdown plugin renders Markdown notes with selected wikitext rules enabled.

**Plugin**  `$:/plugins/tiddlywiki/markdown`

**Upstream** · The upstream parser must be loaded to render Markdown. Keep source text available to readers without the parser.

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

## Isolate rendering changes

Inspect the [bundled pragma](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/template/tiddlers/%24__config_markdown_renderWikiTextPragma.tid) and compare it with any local override. If a heading renders but a wiki link stays literal, check the active rules before changing storage settings. The source and tests below cover Tiddly’s storage integration.

[Implementation](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-editor/markdown-storage.ts) · [Related tests](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-editor/markdown-storage.test.ts) · [Version and scope](../compatibility.md#version-and-verification)

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
