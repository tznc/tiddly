---
description: Compare Markdown conversion and native wikitext storage with two sample notes and verify the files after reload.
---

# Check a Markdown storage conversion

When `$:/config/tiddly/MarkdownStorage` contains `yes`, the [Editor](../reference/plugins/tiddly-editor.md) can convert eligible wikitext during a save. It compares normalized HTML from the original and candidate formats. Unsupported syntax or a rendering mismatch keeps the original format.

## Compare two inputs

Use disposable notes in a backed-up native wiki. Record the setting before you change it. Try a heading and a short list first.

```text
! Equipment

* Map
* Notebook
```

The converter can express the heading as `# Equipment` and the list as Markdown bullets. Next try a dynamic list.

```text
<$list filter="[tag[Survey]sort[title]]"><$link/><br/></$list>
```

This view depends on a widget. It should remain wikitext. The transform also skips system titles, plugin packs, drafts and tiddlers whose type is already something other than wikitext.

## Check what reached disk

1. Save the two test notes with conversion enabled. Inspect their files and content types. Look for both a newly created file and a removed previous file in the [Git diff](../guides/git-backups.md).
2. Reopen the folder and compare the visible heading, list and widget output with the originals. Check custom fields separately.
3. Restore your prior setting. Changing a preference alone does not reconstruct the original source of a converted note. Use the backup for byte-for-byte recovery.

For syntax-sensitive notes, run the [wikitext round-trip check](../guides/edit-wikitext.md). See the [conversion tests](https://github.com/tznc/tiddly/blob/main/src/wiki/plugins/tiddly-editor/wikitext/toMarkdown.test.ts) for further examples.
