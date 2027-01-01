---
description: "Inspect the current-tiddler command contract used by built-in plugins."
title: "Command palette plugin API for TiddlyWiki"
sidebar_label: "Command palette"
---

# Command palette

Inspect the current-tiddler command contract used by built-in plugins.

<PluginShot slug="tiddly-cmdk" />

**Plugin**  `$:/plugins/tiddly-cmdk`

**Internal registration** · A missing palette cannot invoke commands. Provide a separate button for essential actions.

## Command records

`<$tiddly-cmdk/>` provides the command menu. The bundled plugins share an array at `$tw.tiddlyCmdkCommands`. This is a build-specific JavaScript integration. The source helper `registerPaletteCommands` is bundled into its callers and has no standalone module path for user packs.

| Property | Contract |
| --- | --- |
| `id` | String. Built-in registration replaces earlier entries with matching IDs. Namespace yours. |
| `label` | Searchable display string |
| `keywords` | Optional lower-case string of other words that find the command. If a note's title matches what is typed, a command found only by these words is listed below the notes, as is an app command (`scope: "app"`). |
| `options(title, query)` | Optional synchronous function. Returns an array of `{label, value}` string pairs as the query changes. |
| `placeholder` | Optional prompt during option selection |
| `run(title, value)` | Called with the active title and optional selected value. The return value is unused. |

To add a **New …** command, offer a [note type](../plugin-api/anchors.md#note-types) instead. It needs no JavaScript.

## Inspect registrations

In a JavaScript module running inside the wiki, list the registered IDs with the following expression. An empty array can mean that registration has yet to run.

```js
($tw.tiddlyCmdkCommands || []).map(command => command.id)
```

For a visible action that also works without the palette, add a [header button](../plugin-api/anchors.md). A palette action needs a current target.

## Handle repeated registration

Run the inspection twice across a plugin reload. Expect one entry for your ID. If your command displaced another, change the ID before registering again. Prepare option data before opening the menu because the picker expects an array immediately. Recheck that the target exists in `run`.

Widget module in this build — `$:/plugins/tiddly-cmdk/cmdk.js`.

[Implementation](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-cmdk/commands.ts) · [Related tests](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-cmdk/commands.test.ts) · [Version and scope](../compatibility.md#version-and-verification)

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
