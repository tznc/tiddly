---
description: Build a TiddlyWiki dashboard that switches between open and completed surveys using a temporary state tiddler.
---

# Build a switchable review dashboard

Create a wikitext tiddler named Review dashboard in the [sample notebook](./index.md). The buttons below change one temporary selection. They leave the survey records unchanged.

```text
<$button>Open<$action-setfield $tiddler="$:/state/survey/review" $field="text" $value="open"/></$button>
<$button>Done<$action-setfield $tiddler="$:/state/survey/review" $field="text" $value="done"/></$button>

<$list filter="[tag[Survey]field:review{$:/state/survey/review}sort[title]]" emptyMessage="Choose a status">
  <$link/><br/>
</$list>
```

1. Choose **Open**. Expect Estuary and Sandbar.
2. Choose **Done**. Expect Reed bed.
3. Inspect a survey’s `review` field. Switching the list has left it unchanged.

The braces supply the state tiddler's text to the filter. Two copies of this dashboard that use the same state title will follow the same selection. Give independent dashboards distinct state titles. Store durable decisions on the survey records themselves.

To add a summary to Home, use the [Home card tutorial](../tutorials/home-card.md). See also [data and events](../reference/plugin-api/data-and-events.md).
