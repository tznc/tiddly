---
description: Extend the Calendar and sidebar with tagged shadow tiddlers, reuse a reading filter and scope CSS to an anchor.
---

# Add a Calendar tab and sidebar link

Reuse the [reading queue](./first-plugin.md) data in two places. The new pack is independent of the Home card. It works with any ordinary tiddler tagged `Reading`.

<a href="/examples/reading-views.tid" download>Download reading-views.tid</a> and inspect its three inner tiddlers. Each block below describes one inner tiddler in flat `.tid` notation. The download wraps all three as a single [JSON pack](../reference/plugin-api/plugin-packs.md).

## Add a Calendar tab

```text
title: $:/plugins/user/reading-views/tab
tags: $:/tags/tiddly/anchor/calendar-views
caption: Books

<$list filter="[tag[Reading]!field:reading-status[read]sort[title]]" emptyMessage="No unread books"><$link/><br/></$list>
```

The [Calendar](../reference/plugins/tiddly-calendar.md) plugin finds tagged tiddlers and uses each caption as a tab label. The selected date does not change this filter. To list actual events, replace the filter with `[tag[CalendarEvent]sort[calendar-start]]`.

## Link to the view

```text
title: $:/plugins/user/reading-views/nav
tags: $:/tags/tiddly/anchor/sidebar-nav

<$link class="reading-nav" to="$:/plugins/user/reading-views/tab">Unread books</$link>
```

The link opens Calendar on the Books tab. When Calendar is disabled, it opens the tab tiddler in the story, so readers can still reach the list. For more insertion points see [UI anchors](../reference/plugin-api/anchors.md).

## Style your link

```text
title: $:/plugins/user/reading-views/style
type: text/css
tags: $:/tags/Stylesheet

[data-tiddly-anchor="sidebar-nav"] .reading-nav { font-weight: 600; }
```

Scope styling to your contribution. Other sidebar links should keep their existing weight. Check [theme hooks](../reference/plugin-api/themes.md) for stable selectors.

## Verify both paths

Import and [approve](../guides/review-plugins.md) the pack. Open **Calendar → Books** and note the list. Open another page, then select **Unread books** in the sidebar: it shows the same list. Use the Home card to finish a book, then open the list again. If the tab is missing, check the exact anchor tag and Calendar’s enabled state. If the tab is empty, inspect the notes' tags and `reading-status`.

Upstream references include [SystemTags](https://tiddlywiki.com/#SystemTags), [Filters](https://tiddlywiki.com/#Filters) and [ShadowTiddlers](https://tiddlywiki.com/#ShadowTiddlers).

[Try every anchor](./anchor-lab.md) in one practice wiki.
