---
description: "Render citation keys and build a bibliography from reference tiddlers."
title: "Citations plugin API for TiddlyWiki"
sidebar_label: "Citations"
---

# Citations

Render citation keys and build a bibliography from reference tiddlers.

**Plugin**  `$:/plugins/tiddly-cite`

## tiddly-cite

Use Pandoc citation syntax in wikitext. The parser generates `<$tiddly-cite>` with `source` (original text, default empty) and `items` (a JSON array of parsed citations, default `[]`). Prefer the syntax below so the parser constructs the array. Tiddly batches citations from one tiddler for native rendering.

Without the native renderer, a single plain key can use cached in-text citation data from its reference. More complex expressions retain the source text.

## tiddly-bibliography

The optional `filter` selects **notes containing citations**. Omit it to collect citations from the current tiddler. To combine citations from several chapters, use `<$tiddly-bibliography filter="[tag[Chapter]]"/>`.

Reference tiddlers use titles such as `@smith2020` and the tag `$:/tags/Reference`. Without the native renderer, the bibliography uses their cached `cite-entry` fields. An empty `$:/config/tiddly-cite/style-path` selects the default author-date style.

## Example

```text
See [@smith2020].

<$tiddly-bibliography/>
```

Use a key from your own library in place of `smith2020`. Inspect the exported wiki separately if readers need offline citations.

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
