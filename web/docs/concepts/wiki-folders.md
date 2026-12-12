---
sidebar_position: 1
description: "How Tiddly stores a wiki on disk: one .tid file per tiddler in a plain folder."
---

# Wiki folders

Each wiki in Tiddly is a folder. Tiddly writes each tiddler to its own `.tid` file. On a computer, you choose the folder. On a phone, the folder is inside the app's storage.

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

## Changes from outside Tiddly

On a computer, you can edit a `.tid` file in another editor. The wiki shows the change after its next sync with the disk.

## Other formats

On a computer, Tiddly also opens Obsidian vaults and Logseq graphs. To import single tiddlers on a computer, drag `.tid` or `.json` files onto the window. Tiddly names the files and asks you to confirm before it writes them.
