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
| `inbox-top` | Inbox view, above the inbox list. |
| `inbox-bottom` | Inbox view, below the inbox list. |
| `board-top` | Agent board view, above the board. |
| `board-columns` | Agent board, after the built-in columns. Each top-level element is one more column. |
| `calendar-views` | Calendar page, as tabs after Events. Each tagged tiddler is one tab, named by its `caption` field. |

Anchors in wikitext views (`inbox-*`, `board-top`) and `calendar-views` tabs render block wikitext; the others
render inline, so keep them to links, buttons and spans.

Home page cards are a separate hook: tag a tiddler `$:/tags/HomeWidget` (with a `caption`
field) and it becomes a card on Home. The caption is the card's title; add a `tile-page` field with
the title of one of your views to make it a link. Style the card's content with the classes
`tiddly-tile-text`, `tiddly-tile-list` > `tiddly-tile-row` and `tiddly-tile-actions` > `tiddly-tile-action`.

A board column listing cards labelled "review" (tasks are tiddlers tagged `$:/tags/AgentTask`):

    "review-column": {
      "tags": "$:/tags/tiddly/anchor/board-columns",
      "text": "<section class=\"review-column\"><h3>Review</h3><$list filter=\"[tag[$:/tags/AgentTask]contains:agent-labels[review]]\"><div><$link/></div></$list></section>"
    }

A sidebar link that looks like the built-in ones:

    "nav": {
      "tags": "$:/tags/tiddly/anchor/sidebar-nav",
      "text": "<$link to=\"Habits\" class=\"tiddly-nav-item\">Habits</$link>"
    }

## 2. Restyle or hide with CSS

Built-in parts carry `data-tiddly-part` attributes. Hide one with a stylesheet tiddler:

    [data-tiddly-part="sidebar:zettelkasten"] { display: none; }

Parts: `sidebar:<view>` for each sidebar entry (`home`, `inbox`, `review`, `journal`,
`all`, `calendar`, `zettelkasten`, `workflows`, `workshop`, `browser`,
`trash`, `settings`, and `reminders` only while the Calendar plugin is off), `header:controls`,
`header:search`, `header:new`, `inbox:tabs`, `inbox:count`, `inbox:list`, `inbox:item` (with
`data-tiddly-title`), `board:column:<name>` (`todo`, `running`, `needs-input`, `done`) and
`board:card` (with `data-tiddly-status`). Anchor containers carry
`data-tiddly-anchor="<name>"`. Inbox items set inline styles, so override
them with `!important`.

For other parts, read the built-in plugin's stylesheet with `plugin_read {type: "text/css"}`
and target its class names, scoped as tightly as you can. Class names can change between
app versions; `data-tiddly-part` and anchors are kept stable.

## 3. Override a template

Replace a TiddlyWiki core shadow tiddler by shipping one with the same title (topic `structure`).
A built-in plugin's tiddlers (`$:/plugins/tiddly-app-...`) cannot be replaced.
Use it last: a replaced template stops getting the app's fixes.

## 4. Offer a kind of note

Tag a tiddler `$:/tags/tiddly/note-type` and it becomes an entry in the lists of notes a user
can create. Disabling the plugin removes the entry. Fields:

| Field | Meaning |
|---|---|
| `caption` | Name in the menu. Required. |
| `description` | One line below the name. |
| `icon` | [lucide](https://lucide.dev/icons) icon name, such as `chef-hat`. |
| `order` | Number. Lower comes first; the default is 100. Note is always first. |
| `command` | Command palette label. The default is `New` and the caption. |
| `new-title` | Title of the new tiddler. `{YYYY-0MM-0DD}` becomes today's date. Leave it out to start with an empty title. |
| `new-tags`, `new-text`, `new-<field>` | Every other field of the new tiddler. |
| `if-exists` | `open` opens a tiddler that already has the title, which is then the caption by default. Otherwise the new title gets a number. |
| `focus` | `text` puts the cursor in the body. `none` leaves the cursor to the page that `text` opens. The default is the title. |

    "note-types/recipe": {
      "tags": "$:/tags/tiddly/note-type",
      "caption": "Recipe",
      "description": "Ingredients and steps",
      "icon": "chef-hat",
      "new-tags": "Recipe",
      "new-text": "! Ingredients\n\n! Steps"
    }

All and search show the kind of a note that has every tag in `new-tags`. A kind without tags is
known by its `new-type`, unless that is a text type.

A kind that needs more puts action wikitext in its text. It then creates and opens the tiddler
itself; `<<noteTitle>>` is a title that is free to use. The actions run only when the user picks
the entry:

    <$action-createtiddler $basetitle=<<noteTitle>> tags="Recipe"/><$action-navigate $to=<<noteTitle>>/>
