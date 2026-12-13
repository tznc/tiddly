---
sidebar_position: 1
slug: /
description: "Tiddly is a TiddlyWiki app for macOS, Windows, Linux, iOS and Android. It saves each note as its own .tid file."
---

# Tiddly

Tiddly is a TiddlyWiki app for macOS, Windows, Linux, iOS and Android. Tiddly saves each note, which TiddlyWiki calls a tiddler, as its own `.tid` file.

- **On a computer,** you point Tiddly at a folder, and Tiddly opens the folder as a wiki.
- **On a phone,** Tiddly keeps each wiki in its own folder inside the app. Tiddly names the first wiki "My Wiki".

Tiddly runs TiddlyWiki 5 inside the app window. Each wiki is a standard TiddlyWiki folder. For the folder layout, see [Wiki folders](./concepts/wiki-folders.md).

## What Tiddly adds

- **Command palette.** Find a note by its title or text. On a computer, press Cmd+K or Ctrl+K to open the palette. Press Cmd+N or Ctrl+N to make a new note.
- **Version history.** Tiddly keeps each save and each delete. You can compare two versions and restore one.
- **Rich editor.** Write with headings, lists, checklists, tables and images. Tiddly converts the text to and from wikitext.
- **Views.** Home, Inbox, Journal, Calendar, Graph, a tree page, a board and Trash.
- **Calendar.** Events are tiddlers. You can import an `.ics` file.
- **Reminders.** Set a reminder on a note from its toolbar.
- **Workflows.** A workflow is a tiddler with a trigger and a list of actions. Tiddly runs it on save, on a timer or at a set time each day.
- **Agents panel.** On a computer only. A terminal in the wiki folder that starts Claude Code, Codex or Cursor's agent. You install these tools yourself.
- **Export.** On a computer only. Export the wiki as one interactive HTML file or as a static site.

## Where your data lives

| Data | Location |
| --- | --- |
| Notes | `.tid` files in the `tiddlers/` folder of the wiki |
| Search index | `.tiddly/rag-index.json` in the wiki folder |
| List of wikis, version history, workflow runs | `tiddly.db` in the app data folder |

The app data folder depends on the system:

| System | App data folder |
| --- | --- |
| macOS | `~/Library/Application Support/com.tiddly.app/` |
| Windows | `%APPDATA%\com.tiddly.app\` |
| Linux | `~/.local/share/com.tiddly.app/` |
| iOS and Android | The app's own storage. Phone wikis are in its `wikis/` folder. |

Tiddly has no account and no cloud service, and it does not sync between devices. On a computer, you can sync or version a wiki folder with a tool of your choice.
