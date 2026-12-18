---
description: "Display a PDF and connect it to a literature note for quoting and annotation."
title: "PDF plugin API for TiddlyWiki"
sidebar_label: "PDF"
---

# PDF

Display a PDF and connect it to a literature note for quoting and annotation.

**Plugin**  `$:/plugins/tiddly-pdf`

## tiddly-pdf-viewer

`tiddler` defaults to `currentTiddler` and should name a PDF. The optional `note` enables quoting into the named tiddler or its draft. For example, `<$tiddly-pdf-viewer tiddler="Paper.pdf" note="Paper notes"/>`.

## action-pdf-open-beside

Use `tiddler` without a dollar sign. It defaults to the current title. This action creates the literature note on first use, opens the PDF in the side pane, closes its story copy and navigates to the note.

## Persistence

Annotations carry `pdf-annotation`. Preserve PDF files and their `.meta` sidecars together. Check `$:/config/tiddly-pdf/write-back` before experimenting with annotation writes on an original PDF.

## Example

```text
<$button><$action-pdf-open-beside tiddler="Paper.pdf"/>Read beside notes</$button>
```

Import Paper.pdf first. Check that the associated note opens alongside the viewer.

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
