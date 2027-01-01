---
description: "Expand Org-style triple-brace expressions in the context of the current tiddler."
title: "Org macros plugin API for TiddlyWiki"
sidebar_label: "Org macros"
---

# Org macros

Expand Org-style triple-brace expressions in the context of the current tiddler.

**Plugin**  `$:/plugins/tiddly-app-org-macros`

**Bundled library** · The library supplies definitions. Expansion also depends on the Org-mode parser and widgets. Test local definitions separately.

## Library

The library supplies tiddlers under `$:/org-macros/` tagged `$:/tags/Macro/Org`. [Org-mode](./tiddly-org.md) supplies the parser rule and widgets.

| Expression | Source |
| --- | --- |
| `{{{title}}}` | Current title |
| `{{{author}}}` | `author`, falling back to `creator` |
| `{{{date(%Y)}}}` | Creation year |
| `{{{time(%H:%M)}}}` | Current time |
| `{{{modification-time(%Y)}}}` | Modification year |
| `{{{property(name,target)}}}` | Inherited field lookup, target defaults to current title |
| `{{{keyword(name)}}}` | Named keyword |
| `{{{n}}}` | Counter in source order |

## Widget interface

`org-macro` takes `name` and a JSON string array in `args`. Its replacement body can refer to positional arguments such as `$1`. `org-macro-value` implements dynamic values via `kind`, with `format` for times and `name` or `target` for lookups. Expansion stops at a nesting depth of 20, and after 1000 macro calls inside one outermost call.

## Example

```text
<$org-macro name="author" args="[]"/>
```

Check the result in a note with a creator but no author. It should display the creator.

## Override a definition locally

Put `greet: Hello $1` on its own line in the current note’s `macros` field. `{{{greet(Lee\, Sam)}}}` expands to `Hello Lee, Sam`. Missing arguments become empty text. Local definitions take precedence over tagged global definitions named by `macro-name` or the `$:/org-macros/` suffix.

An `.org` note can also define macros with its own `#+MACRO: name body` lines, and `#+AUTHOR:` sets `{{{author}}}`. These win over the other definitions, and their text is read as Org markup. The note editor shows macro calls as typed.

Widget module in this build — `$:/plugins/tiddly-app-org/macro-widget.js`.

[Implementation](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-org/macros-core.ts) · [Related tests](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-org/macros-core.test.ts) · [Version and scope](../compatibility.md#version-and-verification)

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
