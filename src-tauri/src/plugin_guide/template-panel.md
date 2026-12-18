# Template: sidebar panel

plugin_write arguments:

    {
      "slug": "edited-today",
      "name": "Edited today",
      "description": "Sidebar tab listing tiddlers edited today, grouped by tag.",
      "tiddlers": {
        "tab": {
          "caption": "Today",
          "tags": "$:/tags/SideBar",
          "text": "<div class=\"edited-today\">\n<$list filter=\"[!is[system]days:modified[0]tags[]sort[]]\" variable=\"tag\" emptyMessage=\"Nothing edited today.\">\n<h4><<tag>></h4>\n<$list filter=\"[!is[system]days:modified[0]tag<tag>sort[title]]\"><$link/><br/></$list>\n</$list>\n</div>"
        },
        "styles": {
          "type": "text/css",
          "tags": "$:/tags/Stylesheet",
          "text": ".edited-today h4 { color: var(--muted-foreground); font-size: 12px; margin: 8px 0 4px; }"
        }
      }
    }

