# UI kit overview

Tiddly ships its React components as the library module `$:/plugins/tiddly-ui/kit.js`. A plugin widget requires it and renders the same components as Tiddly's own plugins, so its interface matches the app's theme in light and dark mode. There is no build step: the kit gives you React and `h` (`React.createElement`), so plain JavaScript is enough.

```js
var Widget = require("$:/core/modules/widgets/widget.js").widget;
var kit = require("$:/plugins/tiddly-ui/kit.js");
var h = kit.h;

function NameForm(parseTreeNode, options) {
  this.initialise(parseTreeNode, options);
}
NameForm.prototype = new Widget();

NameForm.prototype.render = function (parent, nextSibling) {
  this.parentDomNode = parent;
  var node = this.document.createElement("div");
  parent.insertBefore(node, nextSibling);
  this.domNodes.push(node);
  this.unmount = kit.mount(node, h(kit.Field, null,
    h(kit.FieldLabel, { htmlFor: "name" }, "Name"),
    h(kit.Input, { id: "name", placeholder: "Reading list" })
  ));
};

NameForm.prototype.removeChildDomNodes = function () {
  if (this.unmount) this.unmount();
  Widget.prototype.removeChildDomNodes.call(this);
};

exports["name-form"] = NameForm;
```

Rules:

- Call `kit.mount(node, element)` once per DOM node the widget owns. Mounting again on the same node re-renders in place. Call the function it returns from `removeChildDomNodes`.
- Give each control an `id` and point a `FieldLabel` at it with `htmlFor`. Screen readers then read the label, and clicking the label focuses the control.
- Style with component props (`variant`, `size`, `orientation`). The theme only compiles the classes the kit uses, so arbitrary Tailwind classes in a plugin may not exist.

## Input

A one-line text control. Always label it: put it in a `Field` with a `FieldLabel`, or give it an `aria-label`. A placeholder is not a label.

    h(kit.Input, { id: "title", placeholder: "Reading list" })

Mark a value the user must fix with `aria-invalid`, and say why in a `FieldError`. A read-only input shows a value the user can copy but not change.

    h(kit.Input, { id: "path", readOnly: true, value: "wikis/reading-list" })

`Input` props:

- The props of its HTML element.

## Label

A label for one control. Use `FieldLabel` inside a `Field`; use `Label` for a control that stands alone, such as a checkbox in a toolbar.

    h(kit.Label, { htmlFor: "pinned" }, "Pinned")

`Label` props:

- The props of its HTML element.

## Textarea

A text control for several lines. It grows with its content.

    h(kit.Textarea, { id: "notes", placeholder: "What did you think of it?" })

`Textarea` props:

- The props of its HTML element.
