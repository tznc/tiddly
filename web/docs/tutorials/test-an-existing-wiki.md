---
description: "Run a small desktop migration rehearsal with a transclusion, a custom field and a filter."
---

# Test a customized wiki

You’ll check whether a view survives a trip through Tiddly and back. Use a [working copy](../guides/back-up-wiki.md) of a native folder wiki with other writers closed.

## Add two sample tiddlers

Save each block as a separate plain UTF-8 file inside the copy's `tiddlers/` folder. Use a copy without existing titles named Trial book or Trial shelf.

**Trial book.tid**

```text
title: Trial book
tags: Trial
rating: 4

The left hand of darkness
```

**Trial shelf.tid**

```text
title: Trial shelf

{{Trial book}}

<$list filter="[tag[Trial]field:rating[4]]"><$link/></$list>
```

## Check the view

[Open the folder](../guides/open-tiddlywiki-folder.md). Press **Cmd+K** or **Ctrl+K** and choose Trial shelf. Look for the book text and a link to Trial book. The first line comes from a transclusion. The link comes from the filter.

## Change the result

Close the app. In Trial book.tid change `rating: 4` to `rating: 3`. Reopen Trial shelf. The book text remains while its link disappears. The transclusion still resolves, and the filter now excludes the book.

## Verify the return trip

Open Trial book in Tiddly and add a short sentence. Wait for the file to change, then close Tiddly. Open the copy with your original tools. Check for the sentence and `rating: 3`. Repeat with your own most important template before switching. Discard the practice copy when finished.
