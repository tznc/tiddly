---
description: Try all eight Tiddly UI anchors with one downloadable TiddlyWiki pack and diagnose missing or misplaced contributions.
---

# Test all eight UI anchors

Use the [two Reading notes](./first-plugin.md#prepare-two-notes) and create an ordinary tiddler called Reading list. Enable Inbox, AI Agents and Calendar in the practice wiki if available. The example only contributes display elements. Opening a tab or viewing a column does not run an agent.

<a href="/examples/reading-anchors.tid" download>Download reading-anchors.tid</a>. Inspect and [approve the pack](../guides/review-plugins.md). Each inner tiddler has one tag made by appending the name below to `$:/tags/tiddly/anchor/`.

| Anchor | Expected result in the app |
| --- | --- |
| `sidebar-nav` | Reading list link below the standard views |
| `sidebar-footer` | Practice wiki label near the sidebar controls |
| `header-actions` | Books count of 2 before the standard controls |
| `inbox-top` | Review incoming books heading |
| `inbox-bottom` | Check reading list link below the list |
| `board-top` | Reading assignments heading |
| `board-columns` | One Books column containing two links |
| `calendar-views` | Book index tab with both books, regardless of event dates |

## Change the contribution

Find the inner `header-actions` record. Replace only its `text` with the following wikitext, escaping quotes if editing the JSON directly.

```text
<span>Unread: <$text text={{{ [tag[Reading]!field:reading-status[read]count[]] }}}/></span>
```

Review the changed pack again. Mark one book read with the [queue card](./first-plugin.md). Expect Unread to show 1. The Books column should still list both titles because it uses a different filter.

## Diagnose a missing item

Check the [anchor name and rendering mode](../reference/plugin-api/anchors.md). Verify the pack is enabled, the inner title has no local override and the contribution has no `draft.of` field. Inspect `[all[shadows+tiddlers]tag[$:/tags/tiddly/anchor/calendar-views]]` for the tab. A matching title confirms registration even when Calendar is disabled.

Disable just the example pack and reload. All eight additions should disappear. Leave the ordinary books in place for other tutorials.
