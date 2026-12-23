---
description: Diagnose a slow TiddlyWiki dashboard by isolating filter cost, list rendering, transclusions and plugin refreshes.
---

# Diagnose a slow dashboard

Work on a copy of the same wiki with the same open notes. Pick one repeatable operation, such as opening the dashboard or changing a single review field. Measure it several times before and after each change.

## Separate selection from rendering

1. Replace a full report with its selection count. In the [fixture](./index.md), `<$text text={{{ [tag[Survey]count[]] }}}/>` displays 3.
2. Render only the first two titles with the example below. Compare that with rendering every note body.
3. Restore custom templates one at a time. Check for nested lists that query the whole wiki once per row.

```text
<$list filter="[tag[Survey]sort[title]limit[2]]"><$link/><br/></$list>
```

The example displays Estuary and Reed bed. A final limit reduces the number of rows rendered. The preceding sort still considers every match. Narrow the selection before the sort if your report only needs one site.

## Check updates

If opening is fast but typing is slow, change an unrelated note while the report is visible. A custom widget calling `refreshSelf()` for every change can rebuild its output on every keystroke. Compare the [selective refresh example](../authoring/widget.md). Test deletions too, since a record can leave a result set.

Keep a record of the note count, query, plugin versions and operation you measured. Verify that the optimized report still returns the right titles.
