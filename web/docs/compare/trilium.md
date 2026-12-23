---
title: "TiddlyWiki vs Trilium Notes: how Tiddly compares"
sidebar_position: 6
sidebar_label: Tiddly vs Trilium Notes
description: "Compare Tiddly, a TiddlyWiki app, with Trilium Notes: note trees, attributes, scripting, self-hosted sync, phone apps and how to move your notes."
---

# Tiddly vs Trilium Notes

Trilium Notes arranges notes in one deep tree. A note can appear in several places in the tree, carry attributes and run JavaScript. Tiddly runs TiddlyWiki, where notes have tags and fields and wikitext builds views from them. Both apps work offline and are open source.

The original Trilium author moved the project to maintenance mode in 2024. The community continues it as TriliumNext. Details here are from the TriliumNext repository in December 2026.

## Summary

| | Tiddly | Trilium Notes |
| --- | --- | --- |
| Where notes are stored | One file per note in a folder you choose | A local SQLite database |
| Organization | Tags, fields and links | A note tree with cloned notes, labels and relations |
| Custom views | Wikitext filters, templates and widgets | Scripts in JavaScript and attribute searches |
| Sync | [Hosted sync](../service/sync.md). The free tier syncs 2 wikis. | Your own Trilium sync server |
| Phone | Apps for iOS and Android | A mobile web interface served by your sync server |
| Source code | Open source, Apache 2.0 | Open source, AGPL 3.0 |

## Choose Trilium if

- You organize everything in one tree and clone notes into several branches.
- You want to run your own sync server.

## Choose Tiddly if

- You want each note as a plain file that other tools can read.
- You want native phone apps without running a server.
- You want built-in [calendars](../reference/plugins/tiddly-calendar.md), [Zettelkasten notes](../reference/plugins/tiddly-zettelkasten.md) and [workflows](../reference/plugins/tiddly-workflows.md).

To show a hierarchy in Tiddly, the [tree plugin](../reference/plugins/tiddly-tree.md) lists the children of a root note in their saved order.

## Move notes from Trilium

1. In Trilium, right-click the top note of a subtree and export it as **Markdown**. Unzip the file.
2. [Back up the destination wiki](../guides/back-up-wiki.md), or create an empty one.
3. Drag the `.md` files onto the Tiddly window and choose **Import**. Each file becomes a tiddler named after the file. See [supported file formats](../reference/file-formats.md).
4. Check links and images in a few imported notes. Rebuild labels and relations as tags and fields.

[Download Tiddly](/download/) for your system.
