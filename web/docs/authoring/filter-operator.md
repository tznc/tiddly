---
description: Implement a TiddlyWiki filteroperator module that preserves upstream selection, handles negation and returns matching titles.
---

# Write a filter operator

Core filters already express a reading queue with `[tag[Reading]!field:reading-status[read]]`. A custom operator is useful when many views must agree on the same default for a missing field.

<a href="/examples/reading-tools.tid" download>Download reading-tools.tid</a>. The pack contains the operator below and a [status widget](./widget.md). Review both JavaScript modules before importing into a test wiki.

## Define the operator

Use the inner title `$:/plugins/user/reading-tools/status.js` with `type: application/javascript` and `module-type: filteroperator`.

```js
exports.readingstatus = function(source, operator, options) {
  const wanted = operator.operand || "unread"
  const matches = []
  source(function(tiddler, title) {
    if (!tiddler) return
    const value = tiddler.fields["reading-status"] || "unread"
    if ((value === wanted) !== (operator.prefix === "!")) matches.push(title)
  })
  return matches
}
```

The function follows TiddlyWiki’s [Filter Operators](https://tiddlywiki.com/dev/#Filter%20Operators) interface. The `source` iterator carries the preceding step’s results. Reading the whole wiki here would lose the tag restriction. `operator.operand` is a string and `operator.prefix` carries negation. `options.wiki` is available for lookups. This implementation only needs the input tiddlers.

## Use it in a list

After [review and reload](../guides/review-plugins.md), try the following in a wikitext tiddler with two sample books. Give one `reading-status: read` and leave the other unset.

```text
<$list filter="[tag[Reading]readingstatus[]sort[title]]"><$link/><br/></$list>
```

| Filter step after `tag[Reading]` | Expected result |
| --- | --- |
| `readingstatus[]` | Only the book without a status |
| `readingstatus[read]` | The finished book |
| `!readingstatus[read]` | Every matching book whose status differs from read |

A literal value such as `paused` matches the negated test but fails the default unread test. Missing tiddlers are skipped. The operator never writes fields. Keep the core-only filter for wikis that need to run without this plugin.
