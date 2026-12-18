# Template: data app (habit tracker)

Records are tiddlers tagged `Habit`; check-ins are a list field. A widget draws the grid,
and plain wikitext adds habits. See topics `data` and `widgets`.

    {
      "slug": "habits",
      "name": "Habits",
      "description": "Habit tracker with a weekly grid and streaks.",
      "tiddlers": {
        "widget.js": {
          "type": "application/javascript",
          "module-type": "widget",
          "text": "var Widget = require(\"$:/core/modules/widgets/widget.js\").widget;\nfunction HabitsGrid(p, o) { this.initialise(p, o); }\nHabitsGrid.prototype = new Widget();\nHabitsGrid.prototype.render = function (parent, next) {\n  this.parentDomNode = parent; this.computeAttributes();\n  var doc = this.document, wiki = this.wiki, table = doc.createElement(\"table\");\n  table.className = \"habits-grid\";\n  var days = []; for (var i = 6; i >= 0; i--) { var d = new Date(); d.setDate(d.getDate() - i); days.push($tw.utils.stringifyDate(d).slice(0, 8)); }\n  wiki.filterTiddlers(\"[tag[Habit]sort[title]]\").forEach(function (title) {\n    var tiddler = wiki.getTiddler(title), done = $tw.utils.parseStringArray(tiddler.fields.checkins || \"\");\n    var row = doc.createElement(\"tr\"), name = doc.createElement(\"th\"); name.textContent = title; row.appendChild(name);\n    days.forEach(function (day) {\n      var cell = doc.createElement(\"td\"), on = done.indexOf(day) !== -1; cell.className = on ? \"done\" : \"\";\n      cell.addEventListener(\"click\", function () {\n        var list = on ? done.filter(function (x) { return x !== day; }) : done.concat([day]);\n        wiki.addTiddler(new $tw.Tiddler(tiddler, { checkins: $tw.utils.stringifyList(list) }));\n      });\n      row.appendChild(cell);\n    });\n    table.appendChild(row);\n  });\n  parent.insertBefore(table, next); this.domNodes.push(table);\n};\nHabitsGrid.prototype.refresh = function (changed) {\n  var wiki = this.wiki;\n  if (Object.keys(changed).some(function (t) { var x = wiki.getTiddler(t); return !x || x.hasTag(\"Habit\"); })) { this.refreshSelf(); return true; }\n  return false;\n};\nexports[\"habits-grid\"] = HabitsGrid;"
        },
        "Habits": { "text": "<$habits-grid/>\n\n<$button><$action-createtiddler $basetitle=\"New habit\" tags=\"Habit\"/>Add habit</$button>" },
        "styles": {
          "type": "text/css",
          "tags": "$:/tags/Stylesheet",
          "text": ".habits-grid td { width: 28px; height: 28px; border: 1px solid var(--border); border-radius: var(--radius-sm); cursor: pointer; }\n.habits-grid td.done { background: var(--primary); }\n.habits-grid th { text-align: left; padding-right: 12px; font-weight: 500; }"
        }
      }
    }

Preview: `plugin_preview {plugin: "$:/plugins/user/habits", open: "Habits", seed: {"Drink water": {"title": "Drink water", "tags": "Habit", "checkins": "<two recent dates>"}}}`.
