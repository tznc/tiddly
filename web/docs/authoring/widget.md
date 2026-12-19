---
description: Implement a TiddlyWiki JavaScript widget that reads a field, renders safe text and refreshes when its target changes.
---

# Write a live status widget

The <a href="/examples/reading-tools.tid" download>reading tools pack</a> includes a widget for displaying the `reading-status` field. Use a core [ViewWidget](https://tiddlywiki.com/#ViewWidget) for simple field display. This example shows how to add fallback text and restrict refresh work to relevant changes.

## Define the widget

Use `$:/plugins/user/reading-tools/badge.js` with `type: application/javascript` and `module-type: widget`. TiddlyWiki loads the module at boot.

```js
const Widget = require("$:/core/modules/widgets/widget.js").widget

function Badge(parseTreeNode, options) {
  this.initialise(parseTreeNode, options)
}
Badge.prototype = Object.create(Widget.prototype)
Badge.prototype.constructor = Badge

Badge.prototype.render = function(container, nextSibling) {
  this.parentDomNode = container
  this.computeAttributes()
  this.target = this.getAttribute("tiddler", this.getVariable("currentTiddler"))
  const note = this.target && this.wiki.getTiddler(this.target)
  const value = note ? note.fields["reading-status"] || "unread" : "missing"
  const node = this.document.createTextNode(String(value))
  container.insertBefore(node, nextSibling)
  this.domNodes.push(node)
}

Badge.prototype.refresh = function(changes) {
  const attributes = this.computeAttributes()
  if (!attributes.tiddler && !changes[this.target]) return false
  this.refreshSelf()
  return true
}

exports["reading-badge"] = Badge
```

The export key determines the widget name. `createTextNode` displays field values literally. Recording the node in `domNodes` lets the core remove it during refresh. Calling `refreshSelf` for every unrelated keystroke would repeat work across all visible rows.

## Try it without the Home card

Import the downloaded pack, inspect its two modules and approve it only if you trust the source. Create an ordinary note named Trial book. In a different wikitext tiddler use the following.

```text
<$reading-badge tiddler="Trial book"/>
<$button>Finish<$action-setfield $tiddler="Trial book" reading-status="read"/></$button>
```

The badge starts at **unread**. Click Finish and check that it changes to **read** without reloading. Change the attribute to a nonexistent title to see **missing**. Omitting `tiddler` uses the current title.

For more detail see the upstream [Javascript Widget Tutorial](https://tiddlywiki.com/dev/#Javascript%20Widget%20Tutorial), [refresh examples](https://tiddlywiki.com/dev/#Widget%20refresh%20tutorial%20part%20III) and [RefreshMechanism](https://tiddlywiki.com/#RefreshMechanism).
