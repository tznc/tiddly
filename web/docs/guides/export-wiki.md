---
description: "Choose an interactive or static desktop export, select a theme and check the output before sharing."
---

# Export a wiki as HTML or a static site

To get a public URL hosted by Tiddly, [publish to the web](../service/publish.md). To generate local files, use **File → Export Wiki…** on desktop. For an editable backup, [copy the source folder](./back-up-wiki.md) as well.

1. Choose **Interactive single HTML** for a self-contained wiki interface or **Static site output** for a directory of rendered pages.
2. Choose **tiddly-theme** or **vanilla**. Under **Include subwikis**, select only the sources intended for this audience.
3. Select **Choose folder and export** and choose a new empty destination outside your wiki.
4. Open the generated HTML in a browser. For static pages, check navigation between pages and test relative links from the intended hosting path.

## Before sharing

Search the output files for a private test phrase, hidden notes and attachment names. Hiding a tiddler in the interface does not remove it from an HTML file. Inspect embedded data as well as visible pages.

Test without Tiddly running. Widgets that need local services, such as [Graph](../reference/plugins/tiddly-graph.md) and [Version history](../reference/plugins/tiddly-history.md), cannot rely on the desktop host. For a printable selection see [Documents](../reference/plugins/tiddly-docs.md).

To bring notes back from interactive HTML, [transfer selected tiddlers](./single-file-tiddlywiki.md). A rendered static page cannot reproduce the complete source record.
