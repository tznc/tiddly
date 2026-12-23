---
description: Replace repeated TiddlyWiki dashboard markup with a parameterized procedure and decide when to make it global.
---

# Reuse wikitext with procedures

A procedure is useful when the same view needs different inputs. Here the parameter is a site name. Use the complete example in a new [sample notebook](./index.md) tiddler, starting with the pragma on the first line.

```text
\procedure survey.site(place)
<$list filter="[tag[Survey]field:site<place>sort[title]]" emptyMessage="No surveys">
  <$link/><br/>
</$list>
\end

! North
<<survey.site "north">>

! South
<<survey.site "south">>
```

North should show Estuary and Reed bed. South should show Sandbar. A third call with `"west"` shows the empty message. The angle brackets in `field:site<place>` read the variable. Square brackets would search for the literal word place.

## Share the definition

Keep the procedure local until another page needs it. Then move just the definition through `\end` into a separate tiddler tagged `$:/tags/Global`. Reload and check the original calls. Give shared procedures a distinctive prefix to reduce name collisions.

An older `\define` macro can use textual argument substitution. When porting it, inspect every place it substitutes strings into markup. Prefer a variable in a filter or widget attribute for data. See [Procedure Definitions](https://tiddlywiki.com/#Procedure%20Definitions) and [Org macros](../reference/plugins/tiddly-org-macros.md) for the separate triple-brace syntax.
