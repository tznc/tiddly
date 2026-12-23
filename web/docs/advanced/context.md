---
description: Keep a parent tiddler in scope inside nested list widgets and target actions at the correct row.
---

# Keep the right tiddler in scope

A nested [ListWidget](https://tiddlywiki.com/#ListWidget) normally changes `currentTiddler` on each iteration. An action nested inside it can therefore edit a linked note when you meant to update the outer record.

## Bind the inner result to its own variable

Run this against the [sample notebook](./index.md).

```text
<$list filter="[tag[Survey]sort[title]]">
  <$link/> mentions
  <$list filter="[<currentTiddler>links[]]" variable="target">
    <$link to=<<target>>><$text text=<<target>>/></$link>
  </$list><br/>
</$list>
```

On the Sandbar row, `currentTiddler` remains Sandbar while `target` is Estuary. To check this before attaching an action, insert `<$text text=<<currentTiddler>>/>` inside the inner list.

## Target an action deliberately

Use `$tiddler=<<currentTiddler>>` on a field action for the row, or `$tiddler=<<target>>` for the referenced note. Check the exact API first. Some [Tiddly widgets](../authoring/built-in-actions.md) take `tiddler` without the dollar sign. Test with a pair of notes that have visibly different values.
