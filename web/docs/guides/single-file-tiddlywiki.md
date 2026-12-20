---
description: "Move selected tiddlers from a TiddlyWiki HTML file to Tiddly desktop using a JSON export."
---

# Transfer a single-file TiddlyWiki

Keep the original HTML file. The desktop file drop accepts TiddlyWiki JSON and `.tid` exports. It cannot open the complete HTML application as a wiki folder.

## Export from TiddlyWiki 5

1. Open a copy of the HTML wiki in your browser. In **Advanced Search**, select the **Filter** tab.
2. Run `[all[tiddlers]!is[system]!has[draft.of]]` to select ordinary, saved content. Review the result count. To start smaller, use `[tag[Reading]]`.
3. Use the export control for the filter results and choose **JSON**. Keep the downloaded file alongside the original.
4. In Tiddly, open an empty folder and [import the JSON](./import-tiddlers.md). Check for title collisions with starter content first.

## Check what the selection left behind

A filter selects titles. It does not follow transclusions or copy every dependency. If a note displays `{{Book template}}` incorrectly, check that Book template was selected. Test an embedded image and a relative file link separately. External assets may still refer to the old directory.

The broad filter excludes system tiddlers, including many custom templates and plugins. Bring over specific trusted overrides separately and [review plugin packs](./review-plugins.md) individually. Avoid replacing the app's core, saver or sync adaptor. Keep the original HTML until you can reproduce your important views.
