---
sidebar_position: 1
description: "How Tiddly stores a wiki on disk: one .tid file per tiddler in a plain folder."
---

# Wiki folders

Each wiki in Tiddly is a folder. Ordinary wikitext tiddlers use individual `.tid` files. Other [file formats](../reference/file-formats.md) have their own storage rules. On a computer, you choose the folder. On a phone, the folder is inside the app's storage.

## Layout

```text
Field notes/
├── tiddlywiki.info
└── tiddlers/
    ├── GettingStarted.tid
    ├── Reading list.tid
    └── $__StoryList.tid
```

TiddlyWiki on Node.js reads the same layout. File names encode `$:/` as `$__`, so the system tiddler `$:/StoryList` is in `$__StoryList.tid`.

## The .tid format

A `.tid` file starts with its fields, one per line. A blank line separates the fields from the text.

```text
title: Reading list
tags: books inbox
modified: 20261211094100000

Started //The Dispossessed//. Notes go in [[Le Guin]].
```

## Local data

| Location | Contents |
| --- | --- |
| Wiki root | Project configuration in `tiddlywiki.info` and notes in `tiddlers/` |
| `.tiddly/rag-index.json` inside the wiki | Semantic search index. Written after saving pauses, and built again from your notes if missing |
| `tiddly.db` in app data | Wiki registry, version history and workflow runs |

| System | Default app data location |
| --- | --- |
| macOS | `~/Library/Application Support/com.tiddly.app/` |
| Windows | `%APPDATA%\com.tiddly.app\` |
| Linux | `~/.local/share/com.tiddly.app/` |
| iOS and Android | Private app storage, with wiki folders under `wikis/` |

Tiddly leaves out a file that it cannot read, for example one that is not UTF-8, and names it in a warning. Before a save or a delete replaces such a file, Tiddly copies it to the `conflicts` folder, with `.unreadable` at the end of its name. If it cannot copy the file, it changes nothing. Sync waits until Tiddly can read every file.

If the desktop app cannot open your last wiki, it starts at the wiki chooser and shows why. It renames a damaged `tiddly.db` to `tiddly.db.damaged-<time>` and makes a new one, so the list of recent wikis and the version history start empty.

See [external edits](../guides/external-edits.md) for refresh behavior and [backup and recovery](../guides/back-up-wiki.md) for what to copy.
