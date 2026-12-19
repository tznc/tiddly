---
description: "Understand the relationship between Tiddly’s bundled wiki, your files, installed plugins and desktop services."
---

# How Tiddly runs TiddlyWiki

A TiddlyWiki folder can contain both **content** and **instructions for a particular runtime**. That distinction explains why a note can open correctly while a custom button is missing.

## The app supplies the runtime

A Node.js wiki can load plugins from server directories and use server routes. Tiddly loads a bundled TiddlyWiki core, theme and [built-in plugins](../reference/plugins/index.md) inside the app. Its sync adaptor connects the wiki to the filesystem. A Node.js configuration entry alone cannot supply code to that embedded runtime.

## A view can have several sources

Suppose a plugin provides a reading-list template. Its packaged version is a shadow tiddler. A regular tiddler with the same title takes precedence. Updating the plugin changes the shadow, but your override still wins. If a fix appears missing, compare the two before replacing your customization.

A template can also depend on a widget from a different pack. Moving the template's text transfers the invocation. The destination needs the widget implementation too. This is why [testing a small sample](../tutorials/test-an-existing-wiki.md) is useful before moving a large wiki.

## Files and local services

A save can update a [file in the wiki](./wiki-folders.md) and a history entry in the app database. A folder copy carries the file. An HTML export can render the note independently, but it cannot recreate the local history service. Choose a backup, transfer or export according to what you need to preserve.
