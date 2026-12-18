# Anchors and CSS hooks in the built-in UI

Built-in plugins are compiled; you cannot edit their code. Change them in three ways:

## 1. Insert content at an anchor

Tag a wikitext tiddler with `$:/tags/tiddly/anchor/<name>` and it renders at that place,
live, in tag order (set the order with the tag's `list` field or `list-before`/`list-after`).

| Anchor | Where |
|---|---|
| `sidebar-nav` | Sidebar, after the built-in views (Home, Inbox, ...). Use for links to your own views. |
| `sidebar-footer` | Sidebar footer, above Trash and Settings. |
| `header-actions` | Top bar, before the view controls and search. |

A sidebar link that looks like the built-in ones:

    "nav": {
      "tags": "$:/tags/tiddly/anchor/sidebar-nav",
      "text": "<$link to=\"Habits\" class=\"tiddly-nav-item\">Habits</$link>"
    }

## 2. Restyle or hide with CSS

Built-in parts carry `data-tiddly-part` attributes. Hide one with a stylesheet tiddler:

    [data-tiddly-part="sidebar:zettelkasten"] { display: none; }

Parts: `sidebar:<view>` for each sidebar entry (`home`, `inbox`, `reminders`, `review`,
`journal`, `all`, `calendar`, `zettelkasten`, `trees`, `canvas`, `workflows`, `board`,
`trash`, `settings`), `header:controls`, `header:search`. Anchor containers carry
`data-tiddly-anchor="<name>"`.

For other parts, read the built-in plugin's stylesheet with `plugin_read {type: "text/css"}`
and target its class names, scoped as tightly as you can. Class names can change between
app versions; `data-tiddly-part` and anchors are kept stable.

## 3. Override a template

Replace a built-in shadow tiddler by shipping one with the same title (topic `structure`).
Use it last: a replaced template stops getting the app's fixes.
