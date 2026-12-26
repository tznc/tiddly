---
description: "Compare desktop folder loading and drag-and-drop imports, including matching titles and PDF sidecars."
---

# Supported file formats

## Files inside a native wiki

Tiddly scans the `tiddlers/` tree for `.tid`, Markdown, Org, PDF and Excalidraw files. A PDF can have a companion `.pdf.meta` file. Keep the pair together. Obsidian vaults and Logseq graphs have separate folder handling.

## Desktop file drop

| Extension | Interpretation | Title and collision behavior |
| --- | --- | --- |
| `.tid` | One tiddler | Header title or filename stem. Existing title can be overwritten. |
| `.json` | TiddlyWiki records | Record titles or filename-based fallbacks. Matching titles can be overwritten. |
| `.md` | Markdown source | Filename without extension. Check for an existing title first. |
| `.ics` | Calendar events | One file may yield several [events](./plugins/tiddly-calendar.md). |
| `.apkg` | Anki notes | Reimport matches `anki-note-id`. New notes use the first field with a unique title. |
| `.canvas` | Obsidian canvas | Duplicate canvas names gain a number. Links can update existing notes. A text card is named by the words of its first line, without Markdown marks, or `Untitled`. Titles are cut at the first line break and trimmed. A card whose title then starts with `$:/` is skipped, and the import message says how many. No card takes the canvas name. |
| `.pdf` | PDF tiddler | Keeps the extension. A duplicate becomes `Paper (2).pdf`. |

For the confirmation and error flow see [import tiddlers](../guides/import-tiddlers.md). Use [JSON transfer](../guides/single-file-tiddlywiki.md) for an HTML wiki. [Whole-wiki export](../guides/export-wiki.md) produces interactive HTML or a static site.

For in-place Markdown editing see [vault and graph folder handling](../guides/markdown-folders.md). For read, save and export checks see [platforms](./platforms.md).
