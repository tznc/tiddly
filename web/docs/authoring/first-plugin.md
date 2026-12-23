---
description: Build an installable TiddlyWiki reading queue using HomeWidget, a list filter and an action-setfield button.
---

# Package a reading queue

You’ll create a Home card that displays unread books. One click marks a book read and removes it from the queue. The note stays in your wiki.

## Prepare two notes

In a [practice wiki](../tutorials/first-wiki.md), [import](../guides/import-tiddlers.md) this file as `books.json`.

```json
[
  {"title":"The Dispossessed","tags":"Reading","text":"Read the introduction."},
  {"title":"The Left Hand of Darkness","tags":"Reading","text":"Compare the opening chapters."}
]
```

## Write the card body

```text
<$list filter="[tag[Reading]!field:reading-status[read]sort[title]]" emptyMessage="All caught up">
  <$link/> <$button>Finished<$action-setfield $tiddler=<<currentTiddler>> reading-status="read"/></$button><br/>
</$list>
```

[**ListWidget**](https://tiddlywiki.com/#ListWidget) runs the filter and sets `currentTiddler` to each result in turn. [**LinkWidget**](https://tiddlywiki.com/#LinkWidget) uses that title. The [button](https://tiddlywiki.com/#ButtonWidget) invokes [**ActionSetFieldWidget**](https://tiddlywiki.com/#ActionSetFieldWidget) only when clicked. Passing the row title targets the book. The filter drops that row when `reading-status` becomes `read`.

## Turn the body into a plugin

<a href="/examples/reading-queue.tid" download>Download reading-queue.tid</a> and open it in a text editor. Use it as the working source for this exercise.

- The outer title `$:/plugins/user/reading-queue` identifies the pack. Its `plugin-type` is `plugin` and its content type is `application/json`.
- The blank line ends the header. The JSON body contains a `tiddlers` object. Each key matches the full title of its inner tiddler.
- Find the inner `card` tiddler. Its `text` contains the wikitext above, with quotes escaped for JSON. The `$:/tags/HomeWidget` tag places it on [Home](../reference/plugins/tiddly-dashboard.md).
- Change the inner `caption` from `Reading queue` to `My reading queue`. Save the file as plain UTF-8 text.

For the complete envelope rules see [plugin pack format](../reference/plugin-api/plugin-packs.md) and TiddlyWiki’s [PluginMechanism](https://tiddlywiki.com/#PluginMechanism).

## Install and check the result

1. Drag the edited `.tid` onto Tiddly. Confirm **Import**, then choose **Review**. Check the pack title and the single card tiddler. This pack contains no JavaScript.
2. Select **Approve and reload**. Open **Home** and find My reading queue with two links.
3. Choose **Finished** beside one book. Only that row should disappear. Find the title via the command menu to confirm that the note remains.
4. Finish the second book. The card should display **All caught up**.

For the next exercise, add another note tagged `Reading`. To undo the example, disable the pack and remove the `reading-status` field from your sample notes. Disabling a plugin leaves its data changes in place.
