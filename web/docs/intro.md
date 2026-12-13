---
sidebar_position: 1
slug: /
description: "Tiddly is a desktop app for folder-based TiddlyWikis. It saves each note as its own .tid file in a folder you own."
---

# Tiddly

Tiddly is a desktop app for folder-based TiddlyWikis. You point Tiddly at a folder, and Tiddly opens the folder as a wiki. Each note, which TiddlyWiki calls a tiddler, is saved as its own `.tid` file.

Tiddly runs TiddlyWiki 5 inside the app window. Your wiki stays a standard TiddlyWiki folder. For the folder layout, see [Wiki folders](./concepts/wiki-folders.md).

## What Tiddly adds

- **Command palette.** Press Cmd+K to find a note by its title or text. Press Cmd+N to make a new note.
- **Version history.** Tiddly keeps each save and each delete. You can compare two versions and restore one.
- **Rich editor.** Write with headings, lists, checklists, tables and images. Tiddly converts the text to and from wikitext.
- **Views.** Home, Inbox, Journal, Calendar, Graph, a tree page, a board and Trash.
- **Calendar.** Events are tiddlers. You can import an `.ics` file.
- **Reminders.** Set a reminder on a note from its toolbar.
- **Workflows.** A workflow is a tiddler with a trigger and a list of actions. Tiddly runs it on save, on a timer or at a set time each day.
- **Agents panel.** A terminal in the wiki folder that starts Claude Code, Codex or Cursor's agent. You install these tools yourself.
- **Export.** Export the wiki as one interactive HTML file or as a static site.

## Where your data lives

| Data | Location |
| --- | --- |
| Notes | `.tid` files in the `tiddlers/` folder of the wiki |
| Search index | `.tiddly/rag-index.json` in the wiki folder |
| List of wikis, version history, workflow runs | `~/Library/Application Support/com.tiddly.app/tiddly.db` on macOS |

Tiddly has no account and no cloud service. To use a wiki on two computers, sync or version the wiki folder with a tool of your choice.
