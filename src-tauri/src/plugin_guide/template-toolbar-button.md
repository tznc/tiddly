# Template: tiddler toolbar button

    {
      "slug": "mark-done",
      "name": "Mark done",
      "description": "Toolbar button that sets status: done on the tiddler.",
      "tiddlers": {
        "button": {
          "tags": "$:/tags/ViewToolbar",
          "caption": "Mark done",
          "description": "Set status to done",
          "text": "<$button tooltip=\"Mark done\" class=<<tv-config-toolbar-class>>><$action-setfield $tiddler=<<currentTiddler>> status=\"done\"/>✓</$button>"
        }
      }
    }

`<<currentTiddler>>` is the tiddler whose toolbar is shown.
