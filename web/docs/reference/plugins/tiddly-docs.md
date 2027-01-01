---
description: "Assemble sections from transclusions and expose document preview and export controls."
title: "Documents plugin API for TiddlyWiki"
sidebar_label: "Documents"
---

# Documents

Assemble sections from transclusions and expose document preview and export controls.

**Plugin**  `$:/plugins/tiddly-docs`

**Host service** · Without conversion services, core transclusions can still assemble a reading view. Check mixed formats separately.

## Widgets

Pass `tiddler` explicitly to both widgets. `<$tiddly-docs-preview tiddler="Report"/>` mounts a preview. `<$tiddly-docs-export-button tiddler="Report"/>` opens the document export controls. File conversion needs the app's export service.

An export cannot run a widget that needs the app, such as a calendar. A line in its place names it, and a button or similar control leaves nothing. A plugin from the [Workshop](./tiddly-workshop.md#show-the-plugin-in-exports) leaves nothing either, unless it says what to export.

## Assembly

A transclusion on a line of its own, such as `{{Results}}` or `{{Results||Summary}}`, separates sections. Inline transclusions stay in the surrounding text. Markdown, LaTeX, Typst and Org sections can pass through in source format. TiddlyWiki renders wikitext sections to HTML first. It also renders a Markdown table with a list, heading, quote, code block, divider or embed in a cell, so that the export shows them. A Markdown export writes each table as a pipe table. A cell with lines or blocks holds them as inline HTML on its row, such as `<br>` and `<ul><li>`, as the editor saves it. A [tree](./tiddly-tree.md) becomes one linear document: the text of the note, then each card followed by its children. A `<$tiddly-tree-board/>` on a line of its own becomes the same text.

A note with task fields (`todo`, `priority`, `scheduled`, `deadline` or `closed`) gets one plain line with them above its text, also when another note transcludes it without a template. With Org-mode off, it gets no such line. In Org notes, planning lines and `:LOGBOOK:` entries are exported as plain text. The notes and `.org` files do not change.

A drawing shows as its picture, a PNG inside the file. A drawing that cannot be drawn gives `Drawing: <title>` instead.

A picture note shows as the picture, at a size that fits the page, also when `[img[…]]` or a transclusion in a line, list or table places it. A width or height set in `[img[…]]` stays if it fits. A picture that cannot be read gives `Picture: <title>`. A picture that is only a `_canonical_uri` address is not fetched: it gives `Picture: <title>`, as a link if the address starts with `http` or `https`. A note that holds another binary file, such as a PDF, audio, video or ZIP file, gives `File: <title>`, also when it is transcluded or placed with `[img[…]]`. TID, JSON and CSV exports keep the file data. A picture in a Markdown or Org note, such as `![](Photo.jpg)`, also fits the page or its table cell and stands upright. A width that you write stays if it fits. A Markdown export adds no sizes, and it holds a JPEG or WebP picture as redrawn.

A LaTeX file cannot hold a picture, so LaTeX export writes each PNG and JPEG picture and drawing as a `picture-<hash>.png` or `.jpg` file beside the `.tex` file. Keep them together to compile it. SVG, GIF and WebP pictures become PNG. A picture is never wider than the text column or its table cell. A picture that the wiki does not hold, such as a web address, gives its words instead, as a link for `http` and `https`. The pictures of a note written in LaTeX stay as its author wrote them.

## Example

```text
! Quarterly report

{{Results}}

{{Outlook}}
```

Save the body as Report and preview it from another tiddler. For an entire wiki use [Export Wiki](../../guides/export-wiki.md).

## Set export metadata

On Report set `doc-title` to `Quarterly report` and `doc-authors` to `[[Alex Chen]] Morgan`. The request should have two authors and keep Report as the source title. Clearing `doc-title` restores the source title as the heading. A missing source fails assembly.

Widget module in this build — `$:/plugins/tiddly-docs/docs.js`.

[Implementation](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-docs/assemble.ts) · [Related tests](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-docs/assemble.test.ts) · [Version and scope](../compatibility.md#version-and-verification)

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
