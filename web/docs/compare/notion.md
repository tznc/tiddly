---
title: "TiddlyWiki vs Notion: how Tiddly compares"
sidebar_position: 4
sidebar_label: Tiddly vs Notion
description: "Compare Tiddly, a TiddlyWiki app, with Notion: where notes are stored, offline files, databases, collaboration, price and how to move Notion pages."
---

# Tiddly vs Notion

Notion is a cloud workspace. Your pages and databases are stored on Notion's servers, and teams edit them together in real time. Tiddly runs TiddlyWiki on your device and stores each note as a file in a folder you choose. You add hosted sync and sharing only if you want them.

Details about Notion are from its public website in December 2026. Check its current plans before you decide.

## Summary

| | Tiddly | Notion |
| --- | --- | --- |
| Where notes are stored | Files in a folder on your device | Notion's servers |
| Note format | `.tid`, Markdown and Org files | Blocks in Notion's own format. Export to Markdown, CSV, HTML or PDF. |
| Structured data | Tiddler fields, queried with [filters](../advanced/filters.md) | Databases with table, board, calendar and other views |
| Collaboration | [Invite editors and viewers](../service/share.md) to a synced wiki | Real-time editing, comments and permissions for teams |
| Publish to the web | [Included in the Sync plan](../service/publish.md), or [export a static site](../guides/export-wiki.md) | Publish pages to a Notion site |
| Works without an account | Yes | No |
| Source code | Open source, Apache 2.0 | Closed source |

## Choose Notion if

- A team edits the same pages at the same time every day.
- You rely on Notion databases, forms or integrations with other tools.

## Choose Tiddly if

- You want your notes as plain files that stay readable without the app or an account.
- You want lists and views that you can program with filters, templates and widgets.
- You want [version history](../guides/restore-tiddlers.md), [Git snapshots](../guides/git-backups.md) and [backups](../guides/back-up-wiki.md) that you control.

## Move pages from Notion

1. In Notion, export the workspace or a page as **Markdown & CSV**. Unzip the file.
2. [Back up the destination wiki](../guides/back-up-wiki.md), or create an empty one.
3. Drag the `.md` files onto the Tiddly window and choose **Import**. Each file becomes a tiddler named after the file. See [supported file formats](../reference/file-formats.md).
4. Check links, images and titles in a few imported notes. Notion adds an ID to each exported filename. Rename titles where needed.

Database rows export as CSV, and Tiddly does not import CSV. Rebuild an important database as tiddlers with fields, then list them with a filter.

[Download Tiddly](/download/) for your system.
