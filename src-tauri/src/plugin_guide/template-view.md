# Template: page-level view

A view is a tiddler the user opens like any other. Ship its body as a shadow tiddler with
a plain title, so it is easy to find, and a button to open it.

    {
      "slug": "reading-list",
      "name": "Reading list",
      "description": "A page listing books with their status and rating.",
      "tiddlers": {
        "$:/plugins/user/reading-list/page": {
          "text": "<table class=\"reading-list\"><tr><th>Book</th><th>Status</th><th>Rating</th></tr>\n<$list filter=\"[tag[Book]sort[title]]\">\n<tr><td><$link/></td><td><$view field=\"status\"/></td><td><$view field=\"rating\"/>/5</td></tr>\n</$list></table>"
        },
        "Reading list": { "text": "{{$:/plugins/user/reading-list/page}}" },
        "button": {
          "tags": "$:/tags/PageControls",
          "caption": "Reading list",
          "text": "<$button to=\"Reading list\" tooltip=\"Open the reading list\" class=\"tc-btn-invisible\">Books</$button>"
        }
      }
    }

Preview with seed data:
`plugin_preview {plugin, open: "Reading list", seed: {"Dune": {"title": "Dune", "tags": "Book", "status": "reading", "rating": "5"}}}`.
