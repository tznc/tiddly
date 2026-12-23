---
description: Write a TiddlyWiki JavaScript macro module that counts tagged notes and handles empty and multiword tag names.
---

# Write a JavaScript macro

Build a count for the [two sample books](./first-plugin.md#prepare-two-notes). This macro takes one tag and returns a string of digits. Both read and unread books contribute to the total. For a layout made entirely of wikitext, use a [procedure](../advanced/procedures.md).

## Register the module

<a href="/examples/reading-count.tid" download>Download reading-count.tid</a>. Inspect the inner JavaScript tiddler. Its `module-type` is `macro` and its exported name is the name you use between double angle brackets.

```js
exports.name = "reading-count"
exports.params = [{name: "tag", default: "Reading"}]
exports.run = function(tag) {
  return String(this.wiki.getTiddlersWithTag(tag).length)
}
```

TiddlyWiki binds `this` to the calling widget. Use a regular function to access its wiki. The tag is passed directly to the wiki method, so it never becomes part of an assembled filter expression. Return only the count here. A macro expansion can be interpreted as wikitext.

## Test the expansion

[Review and load the pack](../guides/review-plugins.md). In a practice wiki containing just the two Reading notes, create a wikitext tiddler with this body.

```text
Books: <<reading-count>>

Other: <<reading-count "Book club">>
```

Expect 2 and 0. Tag the first book `Book club` as well, then reopen the report. Expect 2 and 1. Remove the extra tag after testing. To display a count without the module, use `<$text text={{{ [tag[Reading]count[]] }}}/>`. Try that version with the pack disabled.

See the upstream [JavaScript Macros](https://tiddlywiki.com/dev/#JavaScript%20Macros) documentation and the [live widget tutorial](./widget.md) for a component with explicit refresh handling.
