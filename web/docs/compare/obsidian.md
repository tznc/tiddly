---
title: "TiddlyWiki vs Obsidian: how Tiddly compares"
sidebar_position: 2
sidebar_label: Tiddly vs Obsidian
description: "Compare Tiddly, a TiddlyWiki app, with Obsidian: note storage, Markdown, programmable views, plugins, sync, publishing and price."
---

# TiddlyWiki vs Obsidian: how Tiddly compares

Obsidian and Tiddly both keep notes as files in a folder on your device. Obsidian is a Markdown editor with a plugin marketplace. Tiddly runs TiddlyWiki, so filters, templates and widgets can turn notes into custom views without a plugin. Tiddly can also open an Obsidian vault directly.

Details about Obsidian are from its public website in December 2026. Check its current pricing before you decide.

## Summary

| | Tiddly | Obsidian |
| --- | --- | --- |
| Note format | `.tid` files with wikitext or Markdown. Markdown files in a vault. | Markdown files |
| Open an Obsidian vault | [Yes, in place](../guides/markdown-folders.md) | Yes |
| Custom views | Wikitext filters, templates and widgets in any note | Community plugins, such as Dataview |
| Platforms | macOS, Windows, Linux, iOS and Android | macOS, Windows, Linux, iOS and Android |
| Sync | [Hosted sync](../service/sync.md). The free tier syncs 2 wikis. | Paid Obsidian Sync add-on, or your own file sync |
| Publish to the web | [Included in the Sync plan](../service/publish.md), or [export a static site](../guides/export-wiki.md) | Paid Obsidian Publish add-on |
| Share with editors | [Invite members to a wiki](../service/share.md) | Shared vaults through Obsidian Sync |
| Source code | Open source, Apache 2.0 | Closed source |

## What TiddlyWiki adds to your notes

A tiddler can list, sort and transform other tiddlers with a filter. For example, `[tag[Reading]!has[finished]sort[title]]` lists unread books. A template can show the same fields on every book. You write these in the note, and they run on every platform Tiddly supports. See [filters](../advanced/filters.md) and [templates](../advanced/templates.md).

Tiddly also includes plugins for [calendars](../reference/plugins/tiddly-calendar.md), [a link graph](../reference/plugins/tiddly-graph.md), [canvases](../reference/plugins/tiddly-canvas.md), [spaced repetition](../reference/plugins/tiddly-srs.md) and [Zotero citations](../guides/cite-with-zotero.md).

## Choose Obsidian if

- You depend on specific Obsidian community plugins or themes.
- You want pure Markdown with no wikitext.

## Choose Tiddly if

- You want to build views, dashboards and lists from your notes with filters and templates.
- You want sync and publishing on one plan, with a free sync tier.
- You want to keep your vault and try TiddlyWiki on the same files.

## Try Tiddly on a copy of your vault

1. Copy the vault, including the hidden `.obsidian/` folder.
2. Open the copy in Tiddly. Tiddly stores its own state under `.obsidian/tiddly/`.
3. [Check properties, links and the round trip](../guides/markdown-folders.md) before you edit the original.

[Download Tiddly](/download/) for your system.
