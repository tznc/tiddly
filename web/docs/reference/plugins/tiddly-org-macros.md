---
description: "Expand Org-style triple-brace expressions in the context of the current tiddler."
title: "Org macros plugin API for TiddlyWiki"
sidebar_label: "Org macros"
---

# Org macros

Expand Org-style triple-brace expressions in the context of the current tiddler.

**Plugin**  `$:/plugins/tiddly-org-macros`

## Library

The library supplies tiddlers under `$:/org-macros/` tagged `$:/tags/Macro/Org`. [Tasks](./tiddly-org.md) supplies the parser rule and widgets.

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

`org-macro` takes `name` and a JSON string array in `args`. Its replacement body can refer to positional arguments such as `$1`. `org-macro-value` implements dynamic values via `kind`, with `format` for times and `name` or `target` for lookups.

## Example

```text
<$org-macro name="author" args="[]"/>
```

Check the result in a note with a creator but no author. It should display the creator.

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
