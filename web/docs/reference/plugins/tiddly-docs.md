---
description: "Assemble sections from transclusions and expose document preview and export controls."
title: "Documents plugin API for TiddlyWiki"
sidebar_label: "Documents"
---

# Documents

Assemble sections from transclusions and expose document preview and export controls.

**Plugin**  `$:/plugins/tiddly-docs`

## Widgets

Pass `tiddler` explicitly to both widgets. `<$tiddly-docs-preview tiddler="Report"/>` mounts a preview. `<$tiddly-docs-export-button tiddler="Report"/>` opens the document export controls. File conversion needs the app's export service.

## Assembly

A transclusion on a line of its own, such as `{{Results}}` or `{{Results||Summary}}`, separates sections. Inline transclusions stay in the surrounding text. Markdown, LaTeX, Typst and Org sections can pass through in source format. TiddlyWiki renders wikitext sections to HTML first.

## Example

```text
! Quarterly report

{{Results}}

{{Outlook}}
```

Save the body as Report and preview it from another tiddler. For an entire wiki use [Export Wiki](../../guides/export-wiki.md).

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
