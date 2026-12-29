---
description: "Change Org task state and priority, render progress and inspect agenda fields."
title: "Org-mode plugin API for TiddlyWiki"
sidebar_label: "Org-mode"
---

# Org-mode

Change Org task state and priority, render progress and inspect agenda fields.

**Plugin**  `$:/plugins/tiddly-org`

To write an Org note, choose **New…**, then **Org note**. **New Org note** in the command palette does the same. The note opens as Org source and, in the desktop app, is saved as an `.org` file.

**Current build** · Without Org-mode, read the stored fields through core widgets. Hide actions that would need its state transitions.

## Org files

On the desktop, drop a `.org` file on the window and choose **Import**. Tiddly copies it unchanged into the `tiddlers/` folder of the wiki, where you can also put files yourself. The import never replaces a file or a note with the same name.

## action-settodo

`<$action-settodo $tiddler=<<currentTiddler>> $state="NEXT"/>` requests a specific state. Omit `$state` to cycle. The sequence comes from `$:/config/tiddly-org/todo-keywords`. Defaults are TODO, NEXT and WAIT for active tasks and DONE and CANCELLED for terminal states.

Inspect `todo`, `scheduled`, `deadline`, `closed` and `last-repeat` after completion. A repeating task can advance its dates and return to an active state. Writing `todo` directly bypasses that logic.

## action-cyclepriority

`$tiddler` is the target title for both actions. Empty and missing targets leave the wiki unchanged. Both handlers return true even then. For an existing target, the action updates the tiddler and sends `tm-auto-save-wiki`.

An unset or unrecognized `priority` becomes A. Further clicks advance to B, then C, then remove the field.

```text
<$button>
  <$action-cyclepriority $tiddler=<<currentTiddler>>/>
  Cycle priority
</$button>
```

On a disposable task with no priority, four clicks return the field to its original state.

## Task line and commands

The Scheduled and Due chips under a note's title say how often the date repeats. Cmd+K offers **Clear task** only for a note with a task field.

Finishing a task from the Agenda, the Board, Cmd+K, the toolbar or the editor shows a notice with **Undo** for 8 seconds. For a repeating task it names the next date. **Clear task** shows one too. Undo restores the task fields and leaves the rest of the note alone. For a heading in an `.org` file it restores the file, and only if the file has not changed since.

## With the plugin off

Code blocks in the editor keep their language field but have no header arguments field and no Run button. The editor has no task slash commands or `Mod-Shift-T`. Calendar and Reminders show no deadline warnings, and Settings hides **Code blocks**. The task state and dates no longer show under a note's title. Note text and task fields stay as they are.

## org-cookie

`<$org-cookie kind="%" empty="show"/>` renders progress. `tiddler` defaults to the current title. Use `kind="/"` for a fraction. Omit `kind` to infer it. Without `empty="show"` a zero total hides the cookie. `class` appends CSS classes.

`[/]` or `[%]` typed in a wikitext or Markdown note shows the same progress when the note is rendered. The note editor shows them, and macros, as typed.

In an `.org` note, cookies in headings count the subheadings directly below that have a task state, else the section's own top-level checkboxes. With nothing to count, numbers typed by hand stay. The file is not rewritten.

## Links in Org notes

A click on an `id:` or `denote:` link opens the note that holds that ID or identifier. A link to a heading's ID opens the note with that heading. A `file:` link to a denote-named `.org` file opens its note by the identifier in the file name. Other `file:` links open the note named like the file. These lookups need the desktop app.

## Other widgets

`tiddly-org-agenda` and `tiddly-org-today` mount the agenda and Today card. The `text/x-org` parser and `org-source-editor` handle Org documents. The source editor changes only a draft, so closing, reloading or switching wikis asks first while that draft differs from its note. See [Org macros](./tiddly-org-macros.md) for substitutions. Review executable source blocks before granting execution access.

In the desktop app, the agenda and Today card also list the open headings of `.org` files that have a `SCHEDULED` or `DEADLINE` date. A heading row opens its note. Its state button moves to the next keyword of the file's `#+TODO:` lines (`TODO`, `DONE` without them) and writes it to the file.

The row shows the heading as the note does, with its bold, italic and code. A `[1/3]` or `[33%]` count shows as a pill, counted from the note as it is now.

An `.org` note keeps its tasks in its headings. Its note menu and Cmd+K have no commands that set a state, priority or date on the note itself.

The task board shows every heading with a keyword, done ones too, in that keyword's column. Dropping a heading card on a column writes that keyword to the file. A keyword that the file does not have is not written.

The command palette has **Open agenda** and **Open task board**, which open these two views of the Calendar page.

## Creation date of `.org` files

A note's creation date comes from `#+DATE:` or a `:CREATED:` property. A file with neither shows its modification time. Your first edit in Tiddly adds a `#+DATE:` line with that time, in UTC, so later edits do not move the note. Opening a file or syncing a note adds nothing.

## Coordinate with outlines

For an item with `outline-parent` or an existing `outline-done` field, a task state change also updates the outline completion flag. The reverse also holds for a task in an outline: a tick of its checkbox sets the first done state (and closes or repeats the task), and an untick sets the first active state. Test a nonrepeating item in [Bullets](./tiddly-bullets.md) by switching to DONE and back to TODO. Check both the checkbox and the `todo` field.

Widget modules in this build — `$:/plugins/tiddly-org/macro-widget.js`, `$:/plugins/tiddly-org/org.js`, `$:/plugins/tiddly-org/org-editor.js`.

Additional bundled modules for inspection — `$:/plugins/tiddly-org/babel-rule.js` (wikirule), `$:/plugins/tiddly-org/babel.js` (startup), `$:/plugins/tiddly-org/cookie-rule.js` (wikirule), `$:/plugins/tiddly-org/macro-rule.js` (wikirule), `$:/plugins/tiddly-org/org-parser.js` (parser).

[Implementation](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-org/todo-actions.ts) · [Related tests](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-org/todo-actions.test.ts) · [Version and scope](../compatibility.md#version-and-verification)

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
