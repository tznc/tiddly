---
description: Query incoming links, outgoing links and missing targets with TiddlyWiki filters, independently of the desktop Graph view.
---

# Trace links and backlinks

The [sample notes](./index.md) contain three explicit links. Estuary points to Reed bed. Both Reed bed and Sandbar point to Estuary.

## Find both directions

```text
! Outgoing
<$list filter="[[Estuary]links[]sort[title]]"><$link/><br/></$list>

! Incoming
<$list filter="[[Estuary]backlinks[]sort[title]]"><$link/><br/></$list>
```

Expect one outgoing link and two incoming links. Survey index also displays Estuary, but its dynamic list selects names at render time. It does not store a literal link to each result.

## Audit broken links

Add `[[Old pier]]` to Sandbar’s body without creating the target. Run `[tag[Survey]links[]is[missing]sort[title]]` to find Old pier. Repair the link or create the target, then check that the result disappears.

Transclusions have separate relationships. For a template dependency, inspect `transcludes[]` and `backtranscludes[]`. [Canvas](../reference/plugins/tiddly-canvas.md) writes edge markup into notes, so adding a visual edge can affect a backlink report. The [Graph](../reference/plugins/tiddly-graph.md) requires the app’s graph service. These core filters also work in an ordinary TiddlyWiki.
