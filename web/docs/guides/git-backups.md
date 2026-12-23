---
description: Record a private Git snapshot of a TiddlyWiki folder, inspect file changes and rehearse a restore without overwriting current notes.
---

# Back up a wiki with Git

Use Git to preserve a sequence of file changes. Keep a separate [folder backup](./back-up-wiki.md) for ignored files, external assets and a failed drive. Local commits live on the same device as the wiki.

## Record the first snapshot

Close Tiddly and other writers. Work from the native wiki root, alongside `tiddlywiki.info`. Run `git rev-parse --show-toplevel` first. If it reports a parent directory, stop and check that repository's scope. For a folder outside any repository, run `git init` once.

Review what you intend to track. Exclude generated search indexes such as `.tiddly/rag-index.json` in `.gitignore`. Review system tiddlers, attachments, trash, plugin data and private notes before staging. A `private` tag has no effect on Git.

```bash
git status --short --ignored
git add -- tiddlywiki.info tiddlers/
git diff --cached --stat
git diff --cached
```

Add any [subwiki](./subwikis.md) directories and other required files separately after inspection. If the staged content is correct, run `git commit -m "Record wiki before migration"`. A remote repository is optional. Use private storage for personal notes and remember that deleting content later leaves earlier commits intact.

## Check the next change

After a save, close the app and run `git status --short` and `git diff -- tiddlers/`. A rename may appear as a removal and a new file. Stage both and review the staged diff before committing again.

## Rehearse recovery

From the root of a dedicated wiki repository, choose an unused sibling directory.

```bash
git log --oneline -5
git clone --no-local . ../wiki-restore-check
```

The clone starts at the last committed state. Open that folder as a separate wiki and check a recent edit and an attachment. For an earlier snapshot, run `git switch --detach COMMIT_ID` inside the **clone**, replacing `COMMIT_ID` with an ID from the log. Copy any recovered material out of the clone after comparing it with current notes. The original folder remains unchanged.
