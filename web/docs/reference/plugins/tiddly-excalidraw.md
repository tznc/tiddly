---
description: "Embed an Excalidraw scene as an SVG preview with an editor."
title: "Excalidraw plugin API for TiddlyWiki"
sidebar_label: "Excalidraw"
---

# Excalidraw

Embed an Excalidraw scene as an SVG preview with an editor.

<PluginShot slug="tiddly-excalidraw" />

**Plugin**  `$:/plugins/tiddly-excalidraw`

**Current build** · Without the drawing parser and editor, retain the original scene and supply an SVG preview separately.

## excalidraw widget

`tiddler` defaults to `currentTiddler`. Set it to an existing drawing title when embedding a scene elsewhere. The optional `text` attribute supplies scene source. Omit it to follow the stored drawing directly.

## Drawing data

The parser handles `application/vnd.excalidraw+json`. Preserve the full JSON scene when moving a drawing. An SVG preview alone cannot reconstruct the editable elements. The editor library loads on first render. The shared library lives at `$:/config/tiddly-excalidraw/library`.

An element link of the form `#Title` counts as a link from the drawing, so `links[]` and `backlinks[]` include it. A change to a note's title does not change the element link.

## Example

```text
<$excalidraw tiddler="Floor plan"/>
```

Use the name of a drawing in this wiki. The preview shows the scene and offers Edit. The editor saves as you draw. Close (Esc) saves what is pending and closes. Esc first ends what you are doing in the editor, such as typing text, an open menu or a selection.

The editor writes only when you change the drawing, so to open and close a drawing leaves the stored text as it is. A save keeps top-level keys, app state keys and element types that the editor does not know. If the drawing changes elsewhere while it is open, the editor loads the new version, after you close an open text box or link field. If you have a change that is not saved yet, the editor saves your version as `Name (your copy)`, tells you, and continues in the copy. It follows a rename made in the wiki. A change to a deleted drawing writes it back with its type and fields. The editor writes the file as soon as it saves, about a second after your last change. If the file is emptied while the drawing is open, the editor keeps your drawing and writes it back at your next change.

## Check a scene round trip

Save a drawing with an image and a custom background. Reopen it and verify both. Serialization drops deleted elements and unreferenced files. A drawing that cannot be read, for example one with Git conflict markers, shows a message and does not open in the editor. A file that is not valid UTF-8 loads with a replacement character for each bad byte, and Tiddly first keeps the original bytes beside it as `Name.excalidraw.bak`. Broken elements, images and library items are skipped. A skipped element or image stays in the file until you edit the drawing, so keep a copy of the original first.

Widget module in this build — `$:/plugins/tiddly-excalidraw/excalidraw.js`.

Additional bundled modules for inspection — `$:/plugins/tiddly-excalidraw/editor.js` (library), `$:/plugins/tiddly-excalidraw/parser.js` (parser).

[Implementation](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-excalidraw/excalidraw-core.ts) · [Related tests](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-excalidraw/excalidraw-core.test.ts) · [Version and scope](../compatibility.md#version-and-verification)

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
