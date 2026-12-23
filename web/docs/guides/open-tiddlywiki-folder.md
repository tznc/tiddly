---
description: "Choose a wiki root in Tiddly desktop, verify tiddler loading and check changes with your original tools."
---

# Open a Node.js TiddlyWiki folder

On desktop, choose the directory that contains `tiddlywiki.info` and `tiddlers/`. Choosing the inner `tiddlers/` directory can create an unintended nested wiki.

1. [Back up the folder](./back-up-wiki.md) and use a working copy. Stop the Node.js server for this copy.
2. On first launch choose **Open Wiki…**. From an existing wiki use **File → Open…**. Select the copied root.
3. Press **Cmd+K** on macOS or **Ctrl+K** on Windows and Linux. Find a known title, then check a note with tags, a transclusion and a custom field.
4. Change a disposable note. Wait for the file to update, close Tiddly, and compare the working tree with the untouched copy. In a Git checkout use `git status --short` as well as `git diff` to include new files in your review.
5. Reopen the copy with your original tools. Check both the edited note and your custom views before adopting this folder.

## If you see GettingStarted instead

Check the selected path before writing more notes. A new empty wiki receives starter tiddlers. Inspect the [folder layout](../concepts/wiki-folders.md) and confirm the expected files are in a supported format. If only a custom view is missing, check [plugin dependencies](../reference/compatibility.md) separately.

For a folder containing `.obsidian/` or `logseq/`, follow the [Markdown folder guide](./markdown-folders.md).
