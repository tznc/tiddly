---
title: "TiddlyDesktop alternative: Tiddly vs TiddlyDesktop"
sidebar_position: 1
sidebar_label: Tiddly vs TiddlyDesktop
description: "Compare Tiddly and TiddlyDesktop for TiddlyWiki on macOS, Windows and Linux: wiki formats, phones, sync, plugins and how to move a wiki."
---

# Tiddly vs TiddlyDesktop

TiddlyDesktop and Tiddly both run TiddlyWiki 5 as a desktop app. TiddlyDesktop is a window for the wikis you already have. Tiddly stores every tiddler as its own file and adds phone apps, sync and built-in plugins.

Details about TiddlyDesktop are from its public project page in December 2026. Check the current release before you decide.

## Summary

| | Tiddly | TiddlyDesktop |
| --- | --- | --- |
| Runtime | Tauri app with a bundled TiddlyWiki core | NW.js app with a bundled TiddlyWiki core |
| Platforms | macOS, Windows, Linux, iOS and Android | macOS, Windows and Linux |
| Single HTML wiki | [Transfer tiddlers with a JSON export](../guides/single-file-tiddlywiki.md) | Opens and saves the HTML file directly |
| Node.js wiki folder | [Opens the folder](../guides/open-tiddlywiki-folder.md) and writes `.tid` files | Opens the folder with the bundled Node.js TiddlyWiki |
| Obsidian vault or Logseq graph | [Opens the folder](../guides/markdown-folders.md) | Not supported |
| Sync between devices | [Hosted sync](../service/sync.md), with a free tier | Use your own file sync |
| Version history and Trash | [Built in](../guides/restore-tiddlers.md) | Depends on your wiki and its plugins |
| Price | Free app. Paid plans for faster sync and hosted AI. | Free |
| Source code | Open source, Apache 2.0 | Open source |

## Choose TiddlyDesktop if

- Your wiki is a single HTML file and must stay one.
- Your plugins need the Node.js TiddlyWiki server, such as server routes or plugins loaded from server folders.
- You only use a computer.

## Choose Tiddly if

- You want the same wiki on a phone. Tiddly runs on [iOS and Android](../getting-started/installation.md).
- You want one file per tiddler, so Git, backups and external editors see each change. See [wiki folders](../concepts/wiki-folders.md).
- You keep notes in Markdown as well as wikitext. Tiddly opens [Obsidian vaults and Logseq graphs](../guides/markdown-folders.md).
- You want calendars, a link graph, spaced repetition, citations or workflows without hunting for plugins. See the [built-in plugins](../reference/plugins/index.md).

## Plugin compatibility

Tiddly loads its own TiddlyWiki core and plugins inside the app. A plugin that only uses wikitext, widgets, filters and macros usually works. A plugin that needs Node.js does not. [Check TiddlyWiki compatibility](../reference/compatibility.md) and [review each plugin pack](../guides/review-plugins.md) before you move.

## Move a wiki from TiddlyDesktop

1. [Back up the wiki](../guides/back-up-wiki.md). Keep the original until the copy passes your checks.
2. For a wiki folder, [open a copy of the folder](../guides/open-tiddlywiki-folder.md) in Tiddly.
3. For a single HTML file, [export the tiddlers as JSON](../guides/single-file-tiddlywiki.md) and import them into a new folder.
4. Follow the [test an existing wiki](../tutorials/test-an-existing-wiki.md) tutorial with two sample tiddlers and a filter.

[Download Tiddly](/download/) for your system.
