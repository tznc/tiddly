---
description: Create and switch between nested TiddlyWiki folders, manage their paths and choose which subwikis to include in an export.
---

# Organize collections with subwikis

Use a subwiki when a collection should have its own wiki root under the main folder. For example, keep a project archive at `Research/archive/` alongside `Research/tiddlers/`. Use tags instead if you want one filter to operate on the notes in a single open wiki.

## Create and switch

1. [Back up the main wiki](./back-up-wiki.md). Select the wiki title in the top bar and choose **New sub-wiki…**.
2. Enter a name such as **Archive**. Check the suggested path or use **Choose folder…**. The folder must be under the main wiki root and cannot already be registered as a subwiki. Keep it outside the main `tiddlers/` tree.
3. Choose **Create**. Reopen the title menu and select **Archive**. Confirm the heading before editing.
4. Create a test note and check its file under the subwiki’s own `tiddlers/` directory. Select the main wiki title from the same menu to return.

## Rename a wiki

Select the wiki title in the top bar and choose **Rename wiki…**. This renames the open wiki, main or subwiki. Its folder keeps its name.

## Move or export a collection

With the subwiki active choose **Configure subwiki…**. Check any path change carefully. Changing the location can move the folder and an existing target can block the move. Include the main wiki configuration and all nested folders in your backup.

In **File → Export Wiki…**, check **Include subwikis**. The dialog initially selects configured subwikis. Clear every collection you intend to keep out and [inspect the result](./export-wiki.md) before distributing it.

:::danger[Deletion removes files]
**Delete subwiki…** can remove the subwiki directory and its contents from disk. To leave a collection intact, switch back to the main wiki. Verify a separate backup before deleting anything.
:::
