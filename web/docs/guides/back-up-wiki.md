---
description: "Make and verify a recoverable desktop wiki copy, including binary files, sidecars and configuration."
---

# Back up a TiddlyWiki folder

Keep an independent copy before opening a wiki in another application, importing overlapping titles or updating plugins.

## Make a consistent copy

1. Finish edits and check that the latest text has reached disk. Close Tiddly and stop other writers, including any Node.js process serving this folder.
2. Copy the **whole wiki root** to a separate location outside the original tree. Include `tiddlywiki.info`, nested directories, hidden files, attachments and `.meta` files. Copy external assets and separately referenced wikis too.
3. Keep one copy untouched. Make a second working copy for testing. If you use Git, check untracked and ignored files before relying on a commit as your only copy.

For versioned snapshots, see [back up with Git](./git-backups.md).

## Prove you can restore it

Open the working copy with your original tools. Look up a recent edit, a custom field and an attachment. Check a template or transclusion with a known result. Confirm that paths to assets resolve independently of the original folder.

To recover after a failed trial, close all writers and reopen the untouched original. If the original is damaged, restore into a fresh directory. Overlaying an older backup on a newer folder can leave stray tiddlers behind.

## What travels separately

The folder preserves wiki files. Tiddly keeps version history and workflow runs in its [app database](../concepts/wiki-folders.md). Include app data in a protected system backup if those records matter. An [HTML export](./export-wiki.md) serves a different purpose and may omit files or configuration.
