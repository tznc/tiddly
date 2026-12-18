# Storing app data

Store each record as its own tiddler; never one big JSON tiddler. One tiddler per record
syncs across devices without conflicts and shows up in search, tags and history.

- Pick a tag for the record type: `Habit`, `Book`, `Contact`.
- Put structured values in fields (lower-case names): `rating: 4`, `status: reading`,
  `email: ...`. Dates as TiddlyWiki dates (`20261218` or `20261218093000000`).
- Lists of values: a field with a TiddlyWiki list (`checkins: 20261216 20261217`).
- The record's `text` is free notes the user can edit.
- Settings for your app: one config tiddler `$:/config/user/<slug>/...`.

A page that lists records:

    <$list filter="[tag[Book]sort[title]]">
      <div class="book"><$link/> <$view field="rating"/>/5</div>
    </$list>

Creating a record with a button:

    <$button>New book
      <$action-createtiddler $basetitle="New book" tags="Book" rating="0">
        <$action-navigate $to=<<createTiddler-title>>/>
      </$action-createtiddler>
    </$button>

`plugin_preview` cannot see the user's wiki: pass sample records in `seed`.
