---
description: "Import selected files, avoid replacing matching titles and verify partial imports."
---

# Import TiddlyWiki JSON and .tid files

Open the destination wiki in Tiddly. The web app takes `.tid` and `.json` files; the desktop app takes [more formats](../reference/file-formats.md). To work on an existing folder directly, [open its root](./open-tiddlywiki-folder.md) instead.

:::warning[Check trust and title collisions]
Only import trusted files. Wikitext and macros run inside your wiki, and a plugin you approve can run code. An imported `.tid` or JSON record titled `Reading list` can replace the existing Reading list even if the filename differs. [Back up the wiki](./back-up-wiki.md) before continuing.
:::

1. Inspect the exported titles. Use a temporary empty wiki if you need to compare several hundred records first.
2. Drag the files from your file manager onto the open window. Check the listed filenames. Choose **Cancel** if the list differs from what you intended.
3. Choose **Import**. Check the notification for the title or count, then look for any **Could not import** messages. A batch can succeed for some files and fail for others.
4. Search for a known imported title. Compare text, tags and at least one custom field to the source. For a plugin pack, continue to [plugin review](./review-plugins.md).

## Minimal JSON export

```json
[{"title":"Import check","tags":"Reading [[Field notes]]","text":"See [[Reading list]].","rating":"4"}]
```

Save as `check.json`. After importing into a practice wiki, look for **Import check**, two tags and `rating` set to `4`. The link alone does not create Reading list.

If the dialog never appears, check the extension against [supported file formats](../reference/file-formats.md). For a partial import, correct and retry just the failed files.
