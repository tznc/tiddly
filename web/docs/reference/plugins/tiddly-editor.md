---
description: "Embed a title or body editor and control how wikitext reaches disk."
title: "Editor plugin API for TiddlyWiki"
sidebar_label: "Editor"
---

# Editor

Embed a title or body editor and control how wikitext reaches disk.

**Plugin**  `$:/plugins/tiddly-editor`

**Current build** · The rich editor and its save transform ship together. Use a backed-up source file to inspect content if the editor is unavailable.

## Widgets

| Widget | Inputs | Result |
| --- | --- | --- |
| `tiddly-editor` | `tiddler` defaults to `currentTiddler`. Set `readonly="yes"` for display. | Mounts the body editor |
| `tiddly-title-editor` | `tiddler` defaults to `currentTiddler` | Edits the title. Confirming a rename can move the file. Links to the note in other wikitext, Markdown and Org notes and drawings follow the new title. Embeds (`{{Title}}`) in wikitext and Markdown notes follow it too. |

## Plain source

Before it opens a note, the editor writes the note back in memory and compares how TiddlyWiki reads both versions. If they differ, or if the editor would show the source of a macro, widget, transclusion or plugin rule inside a sentence, TiddlyWiki draws the note instead, with an **Edit** button. **Edit** opens the plain source, which saves exactly what you type. **Done** shows the note again. A note with tasks and such syntax stays in the editor, where you can tick them.

## Code completion

In a note's plain source and in HTML, widget, macro, transclusion and pragma blocks, a menu at the cursor completes what you type. The names are those of your wiki, with the ones from plugins and from the note itself.

| After | The menu offers |
| --- | --- |
| `<` or `</` | HTML tags, or the tag to close |
| `<$` | Widgets |
| A space in a tag | Its attributes, once you type a letter |
| `<<` | Macros, procedures, functions and variables, then their parameters |
| `[` in a filter | Filter operators, then note titles after `tag[` |
| `{{` or `[[` | Note titles |
| `\` at the start of a line | Pragmas |

In the text of a note, the menu opens only for `[[`, `{{` and, in a wikitext note, `<<`. Markdown has no macro calls.

Enter or Tab takes the selected name, the arrow keys move, and Escape closes the menu. Ctrl+Space opens it.

## Links

A click on a link in the body places the cursor. Ctrl+click or Cmd+click opens the note or the web page. While the cursor is inside a link, a bar below it offers **Open**, **Edit** and **Remove link**; Escape closes the bar until the cursor moves.

A link to a note that does not exist is in italics with a dashed underline.

## Keys

| Keys | Cursor in | Result |
| --- | --- | --- |
| Tab or Enter | Title | Saves the title and moves to the body |
| Shift+Tab | Body | Outdents an indented block. In a nested list item it outdents the item, and in a table it moves to the previous cell. Otherwise it selects the title. |
| Shift+Tab | Title | Moves to the note's buttons |
| Alt+F10 | Body | Moves to the formatting buttons |
| Tab | Body | Indents the selected blocks of a wikitext note, up to 6 levels; a block that the saved text cannot indent shows none. In a list it indents the item, and in a table it moves to the next cell. Otherwise it only keeps the focus in the note. |
| Enter | Empty indented paragraph | Outdents it |
| Backspace | Start of an indented block | Outdents it |
| Enter or Shift+Enter | Table cell | Starts a new line in the cell, saved as `<br>` |
| Tab or Shift+Tab | List item or code block in a table cell | Indents or outdents the item. The caret stays in the cell. |

## Storage

A table row is one line of text. Lists, headings, quotes, code blocks and dividers in a cell are saved as HTML (`<ul>`, `<h2>`, `<blockquote>`, `<pre><code>`, `<hr>`), which TiddlyWiki and Markdown draw. The editor reads back only these tags. An embed in a cell shows the name of its note. Ctrl+click or Cmd+click on the name opens the note. In a read-only note a plain click opens it.

When `$:/config/tiddly/MarkdownStorage` contains `yes`, a `tiddly-save-transform` module converts eligible wikitext to Markdown for disk. The open tiddler can still contain wikitext until reload. Inspect the disk copy before relying on a source format. See [Markdown](./tiddlywiki-markdown.md) and [save transforms](../plugin-api/modules.md).

## Example

```text
<$tiddly-editor tiddler="Reading list" readonly="yes"/>
```

Displays Reading list in another tiddler. Avoid embedding an editor inside its own content.

## Check conversion eligibility

The converter skips system titles, plugin records, drafts and non-wikitext formats. It compares normalized HTML before accepting a conversion. A mismatch keeps the wikitext. [Compare the stored files](../../advanced/storage.md) with a simple heading and a note that depends on a widget.

Widget module in this build — `$:/plugins/tiddly-editor/widgets`. Save transform module — `$:/plugins/tiddly-editor/markdown-storage.js`. Relinker modules — `$:/plugins/tiddly-editor/link-relinker.js`, and `$:/plugins/tiddly-editor/tree-relinker.js`, which keeps a renamed tree's cards. Startup module — `$:/plugins/tiddly-editor/markdown-read-embed.js`: the read view of a Markdown note shows a line that holds only `![[Title]]` as it shows `{{Title}}`. Startup module — `$:/plugins/tiddly-editor/note-links.js`.

[Implementation](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-editor/wikitext/toMarkdown.ts) · [Related tests](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-editor/wikitext/toMarkdown.test.ts) · [Version and scope](../compatibility.md#version-and-verification)

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
