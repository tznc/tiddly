---
title: "TiddlyWiki vs Logseq: how Tiddly compares"
sidebar_position: 3
sidebar_label: Tiddly vs Logseq
description: "Compare Tiddly, a TiddlyWiki app, with the Logseq desktop app: outlines, journals, file graphs, queries, sync and how to open a Logseq graph."
---

# Tiddly vs Logseq

Logseq is an outliner. Every page is a list of blocks, and a daily journal page is the default place to write. Tiddly runs TiddlyWiki, where each note is a tiddler with a title, tags and fields. Tiddly can open a Logseq file graph and edit its pages in place.

Details about Logseq are from its public website and repository in December 2026. Check the current release before you decide.

## Summary

| | Tiddly | Logseq |
| --- | --- | --- |
| Unit of content | A tiddler, stored as one file | A block inside a page |
| Note format | `.tid`, Markdown and Org files | Markdown and Org files in a file graph |
| Open a Logseq file graph | [Yes, in place](../guides/markdown-folders.md) | Yes |
| Outlines | [Bullets plugin](../reference/plugins/tiddly-bullets.md) reads a nested outline as tiddlers | Every page is an outline |
| Queries | TiddlyWiki [filters](../advanced/filters.md) in any note | Simple and advanced queries |
| Tasks | [Org-style task states](../reference/plugins/tiddly-org.md), [calendars](../reference/plugins/tiddly-calendar.md) and [workflows](../reference/plugins/tiddly-workflows.md) | TODO and DOING markers with scheduled dates |
| Sync | [Hosted sync](../service/sync.md). The free tier syncs 2 wikis. | Logseq Sync, or your own file sync |
| Source code | Open source, Apache 2.0 | Open source, AGPL 3.0 |

## Choose Logseq if

- You think in nested bullets and write mostly in a daily journal.
- You reference and embed single blocks often.

## Choose Tiddly if

- You want each note to be a separate, addressable unit with its own fields.
- You want custom views built from filters and templates, not only queries.
- You want [version history and Trash](../guides/restore-tiddlers.md) for every note.

## Try Tiddly on a copy of your graph

1. Copy the graph folder, including `logseq/`.
2. Open the copy in Tiddly. Tiddly stores its own state under `logseq/tiddly/`.
3. Check a journal date against the filename format in `logseq/config.edn`. The default is `yyyy_MM_dd`.
4. [Check properties, nested bullets and the round trip](../guides/markdown-folders.md) before you edit the original.

[Download Tiddly](/download/) for your system.
