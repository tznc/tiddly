---
description: "Check wikitext changes from an external editor and diagnose a stale or missing note."
---

# Edit tiddler files outside Tiddly

Avoid editing the same tiddler in two places at once. For a bulk rewrite, [back up](./back-up-wiki.md), close Tiddly and stop any other writer first.

1. Choose a disposable `.tid` file and confirm its `title` field. Preserve the blank line between metadata and text.
2. Change a sentence in the body and save the file. Keep its title and filename unchanged.
3. Return focus to Tiddly. The app requests a refresh on focus and also polls for updates. Open the title through the command menu and check the sentence.
4. For custom markup, compare the stored text after another save and reload. Use the [wikitext check](./edit-wikitext.md) before running the same conversion across a folder.

## If changes are missing

Check the wiki root and search by the **title field**. A filename change alone does not rename that field. Look for another file with the same title, an unsupported extension or a missing `title` header. Inspect [file formats](../reference/file-formats.md). Preserve both versions separately before resolving conflicting edits.

## If two files have one title

Tiddly shows one of them and displays a warning. Among files of one format, it shows the file with the shortest name, so `Note.tid` wins over `Note (conflicted copy).tid`. If the names are equally long, the file in the fewest folders wins. Both files stay in place. A `.md` file and a `.tid` or `.org` file with one title can be left over from a change of format. Tiddly shows the format of the newest file. It removes the other file only when the shown file holds all of its content. A different one moves to the `conflicts` folder in the wiki.

## If the wiki folder is missing

If you rename, move or unmount the folder of an open wiki, Tiddly says that it cannot find the folder. It keeps the notes on screen, deletes nothing from your other devices and does not create a new folder. Put the folder back under the same name to save changes again. Do not close Tiddly before you do if you made changes in the meantime.
