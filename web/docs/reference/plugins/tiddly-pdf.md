---
description: "Display a PDF and connect it to a literature note for quoting and annotation."
title: "PDF plugin API for TiddlyWiki"
sidebar_label: "PDF"
---

# PDF

Display a PDF and connect it to a literature note for quoting and annotation.

<PluginShot slug="tiddly-pdf" />

**Plugin**  `$:/plugins/tiddly-pdf`

**Current build** · The viewer needs a PDF source. Without the viewer, query annotation notes directly by source title.

## tiddly-pdf-viewer

`tiddler` defaults to `currentTiddler` and should name a PDF. The optional `note` enables quoting into the named tiddler or its draft. An Org note gets the highlighted words in a `#+begin_quote` block with a link to the highlight; other notes transclude the annotation. For example, `<$tiddly-pdf-viewer tiddler="Paper.pdf" note="Paper notes"/>`.

## action-pdf-open-beside

Use `tiddler` without a dollar sign. It defaults to the current title. This action creates the literature note on first use, opens the PDF in the side pane, closes its story copy and navigates to the note.

## Persistence

Annotations carry `pdf-annotation`. Preserve PDF files and their `.meta` sidecars together. Check `$:/config/tiddly-pdf/write-back` before experimenting with annotation writes on an original PDF.

## Example

```text
<$button><$action-pdf-open-beside tiddler="Paper.pdf"/>Read beside notes</$button>
```

Import Paper.pdf first. Check that the associated note opens alongside the viewer.

## Query annotation records

Use `[tag[pdf-annotation]field:pdf-source[Paper.pdf]nsort[pdf-page]]` to put page 2 before page 10. Read `pdf-rects` as JSON. Text selections can carry `pdf-quote`. For `pdf-kind` set to `region`, preserve the `pdf-snapshot` reference when copying records.

Widget module in this build — `$:/plugins/tiddly-pdf/viewer.js`.

Additional bundled modules for inspection — `$:/plugins/tiddly-pdf/pdf-lib.js` (library), `$:/plugins/tiddly-pdf/pdfjs.js` (library), `$:/plugins/tiddly-pdf/snapshot-gc.js` (startup).

[Implementation](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-pdf/pdf-core.ts) · [Related tests](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-pdf/pdf-core.test.ts) · [Version and scope](../compatibility.md#version-and-verification)

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
