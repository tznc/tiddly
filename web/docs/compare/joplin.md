---
title: "TiddlyWiki vs Joplin: how Tiddly compares"
sidebar_position: 5
sidebar_label: Tiddly vs Joplin
description: "Compare Tiddly, a TiddlyWiki app, with Joplin notes: storage, Markdown, notebooks and tags, sync, encryption and how to move your notes."
---

# Tiddly vs Joplin

Joplin is an open-source Markdown note app. It keeps notes in notebooks inside a local database and syncs them through a cloud service you choose. Tiddly runs TiddlyWiki and stores each note as a separate file in a folder. In Tiddly, notes can also list, filter and display other notes.

Details about Joplin are from its public website and repository in December 2026. Check the current release before you decide.

## Summary

| | Tiddly | Joplin |
| --- | --- | --- |
| Where notes are stored | One file per note in a folder you choose | A local database in the Joplin profile folder |
| Note format | `.tid`, Markdown and Org files | Markdown |
| Organization | Tags, fields and links between tiddlers | Notebooks, sub-notebooks and tags |
| Custom views | Wikitext filters, templates and widgets in any note | Plugins |
| Sync | [Hosted sync](../service/sync.md). The free tier syncs 2 wikis. | Joplin Cloud, Dropbox, OneDrive, Nextcloud, WebDAV, S3 or a local folder |
| Platforms | macOS, Windows, Linux, iOS and Android | macOS, Windows, Linux, iOS and Android |
| Source code | Open source, Apache 2.0 | Open source, AGPL 3.0 |

## Choose Joplin if

- You want to sync through your own Nextcloud, WebDAV or S3 storage.
- You clip web pages into notes often with the Joplin web clipper.

## Choose Tiddly if

- You want each note as its own file, so Git and external editors see each change. See [wiki folders](../concepts/wiki-folders.md).
- You want notes that build views from other notes, such as a reading list sorted by a field.
- You want built-in [calendars](../reference/plugins/tiddly-calendar.md), [spaced repetition](../reference/plugins/tiddly-srs.md) and [a link graph](../reference/plugins/tiddly-graph.md).

## Move notes from Joplin

1. In Joplin, export your notes as **MD - Markdown + Front Matter**.
2. [Back up the destination wiki](../guides/back-up-wiki.md), or create an empty one.
3. Drag the `.md` files onto the Tiddly window and choose **Import**. Each file becomes a tiddler named after the file. See [supported file formats](../reference/file-formats.md).
4. Check tags, links and attachments in a few imported notes before you import the rest.

[Download Tiddly](/download/) for your system.
