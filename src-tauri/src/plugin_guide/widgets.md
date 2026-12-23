# Widgets

A widget module renders DOM for `<$name/>` in wikitext. The export key must match the
widget name used in wikitext exactly; `plugin_validate` checks this.

    var Widget = require("$:/core/modules/widgets/widget.js").widget;

    function HabitsGrid(parseTreeNode, options) {
      this.initialise(parseTreeNode, options);
    }
    HabitsGrid.prototype = new Widget();

    HabitsGrid.prototype.render = function (parent, nextSibling) {
      this.parentDomNode = parent;
      this.computeAttributes();
      this.execute();
      var node = this.document.createElement("div");
      node.className = "habits-grid";
      // read data: this.wiki.filterTiddlers("[tag[Habit]]"), this.wiki.getTiddler(title)
      parent.insertBefore(node, nextSibling);
      this.domNodes.push(node);
    };

    HabitsGrid.prototype.execute = function () {
      this.tag = this.getAttribute("tag", "Habit");
    };

    // Re-render when attributes or the tiddlers you show change.
    HabitsGrid.prototype.refresh = function (changedTiddlers) {
      var changed = this.computeAttributes();
      if (Object.keys(changed).length || Object.keys(changedTiddlers).some(function (t) {
        var tiddler = this.wiki.getTiddler(t);
        return !tiddler || tiddler.hasTag(this.tag);
      }, this)) {
        this.refreshSelf();
        return true;
      }
      return false;
    };

    exports["habits-grid"] = HabitsGrid;

Writing data from a widget: `this.wiki.addTiddler(new $tw.Tiddler(old, {field: value}))`
or send a message: `this.dispatchEvent({type: "tm-navigate", navigateTo: title})`.
Tiddly saves changed tiddlers to disk through its sync adaptor; never call the Tiddly
bridge (`__TW_TAURI_BRIDGE__`) — the review dialog flags it as a risk.

Prefer wikitext (`$list`, `$button`, `$action-setfield`, `$checkbox`, `$edit-text`) when it
can do the job: no JavaScript means a lighter review for the user.
