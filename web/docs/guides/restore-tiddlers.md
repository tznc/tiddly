---
description: "Recover a note from Trash or compare and restore saved versions in Tiddly."
---

# Restore a deleted tiddler or an earlier version

## The note is gone

1. Open **Trash** and locate the title and deletion time.
2. Choose **Restore**. You stay in Trash. To read the note now, choose **Open** on the notice. **Delete forever** discards the stored copy.
3. If another note now uses the title, the restored note gets a suffix such as `(from trash)` or `(from trash) 2`, and the notice says so. Links to the old title go to the other note. Compare both before consolidating them.

Deleting a file from the filesystem can bypass Trash. If the note is missing, check your [backup](./back-up-wiki.md).

## The note exists but the text changed

1. Open the note and select **Version history** in its **⋯** menu.
2. Select a timestamp. On a phone, use the list at the top. **Preview** shows that snapshot. **Changes** compares it to the previous one in the list.
3. Check the content, tags and type. To recover only a passage, copy it from the preview. To replace the current version, choose **Restore this version**.
4. Confirm **Restored**, close the dialog and check the note. Restoring records another save.

**No saved versions yet** means this history has no snapshots for the title. Check the original device and wiki. The [local database](../concepts/wiki-folders.md) stores history separately from the folder.
