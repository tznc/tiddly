---
description: Combine TiddlyWiki filter runs with intersections, unions, subtraction and a final sort, using a four-note fixture.
---

# Combine filter runs

Use the [sample notebook](./index.md). Each operator in a run receives the preceding selection. A new run can introduce more titles, subtract them or continue processing the accumulated output.

## Narrow one selection

```text
<$list filter="[tag[Survey]field:site[north]field:review[open]]"><$link/></$list>
```

Only Estuary matches all three conditions. Remove the review condition and Reed bed returns. A second independent run for the review field would also pick up Sandbar.

## Combine selections

| Filter | Expected titles |
| --- | --- |
| `[tag[Survey]field:site[north]] [tag[Survey]field:review[open]] +[sort[title]]` | Estuary, Reed bed, Sandbar |
| `[tag[Survey]] -[field:review[done]] +[sort[title]]` | Estuary, Sandbar |
| `[tag[Survey]sort[title]limit[2]]` | Estuary, Reed bed |

The `+` run sorts the combined selection. Putting the sort only in the final unprefixed run sorts just that run. To find a surprising result, run each part alone and add operators back one at a time.

## Choose the right filter language

These examples use core [TiddlyWiki filters](https://tiddlywiki.com/#Filters). A Tiddly [on-save workflow](../tutorials/build-a-workflow.md) accepts an exact title or `tag:Name` instead. To implement a custom operator, follow the [plugin tutorial](../authoring/filter-operator.md).
