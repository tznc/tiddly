---
description: "Create a wikitext plugin contribution that lists reading notes on the Home page."
---

# Build a Home card

You’ll add a **Reading queue** card to Home and update its contents without editing the card. Start with a disposable desktop wiki and the Dashboards plugin enabled.

## Import a book and a card

Save the following as `reading-demo.json` in a text editor. It contains an ordinary note and a dashboard contribution.

```json
[
  {"title":"Trial novel","tags":"Reading","text":"Read chapter one."},
  {"title":"Trial queue","tags":"$:/tags/HomeWidget","caption":"Reading queue","home-widget-priority":"20","text":"<$list filter='[tag[Reading]sort[title]]'><$link/><br/></$list>"}
]
```

Drop the file onto the wiki and choose **Import**. You should see a count of two imported tiddlers.

## Follow the link

Open **Home**. Find Reading queue and follow **Trial novel**. You should see “Read chapter one.” The card gets its label from `caption` and its contents from the list filter.

## Change the list

Add the `Reading` tag to another ordinary note. Return to Home. The card now includes the new title in alphabetical order. Remove the tag again and the link disappears.

## Clean up or package the card

Remove `$:/tags/HomeWidget` from Trial queue to withdraw the card. Move the two practice tiddlers to Trash. To distribute the same contribution, use the [plugin pack example](../reference/plugin-api/plugin-packs.md). See [Home](../reference/plugins/tiddly-dashboard.md) for ordering and visibility.
