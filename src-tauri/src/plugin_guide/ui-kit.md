# UI kit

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

## Field

A `Field` groups one control with its label, description and error. Put fields in a `FieldGroup` to space them evenly, and related fields in a `FieldSet` with a `FieldLegend`.

    h(
      kit.Field,
      null,
      h(kit.FieldLabel, { htmlFor: "name" }, "Name"),
      h(kit.Input, {
        id: "name",
        placeholder: "Reading list",
        "aria-describedby": "name-help",
      }),
      h(kit.FieldDescription, { id: "name-help" }, "Shown in the sidebar."),
    )

When a value is wrong, set `data-invalid` on the `Field` and `aria-invalid` on the control, and say how to fix it in a `FieldError`. The error is announced to screen readers.

    h(
      kit.Field,
      { "data-invalid": true },
      h(kit.FieldLabel, { htmlFor: "slug" }, "Slug"),
      h(kit.Input, {
        id: "slug",
        "aria-invalid": true,
        defaultValue: "Reading List",
      }),
      h(kit.FieldError, null, "Use lowercase letters, digits and dashes."),
    )

Put a switch or checkbox beside its label with `orientation="horizontal"`.

    h(
      kit.Field,
      { orientation: "horizontal" },
      h(kit.FieldLabel, { htmlFor: "sync" }, "Sync this wiki"),
      h(kit.Switch, { id: "sync" }),
    )

    h(
      kit.FieldSet,
      null,
      h(kit.FieldLegend, null, "Book"),
      h(
        kit.FieldGroup,
        null,
        h(
          kit.Field,
          null,
          h(kit.FieldLabel, { htmlFor: "book-title" }, "Title"),
          h(kit.Input, { id: "book-title" }),
        ),
        h(
          kit.Field,
          null,
          h(kit.FieldLabel, { htmlFor: "book-notes" }, "Notes"),
          h(kit.Textarea, { id: "book-notes" }),
        ),
      ),
    )

`Field` props:

- `orientation`: `"horizontal" | "vertical" | null`. `horizontal` puts the label beside the control, for switches and checkboxes.

`FieldContent` props:

- The props of its HTML element.

`FieldDescription` props:

- The props of its HTML element.

`FieldError` props:

- `errors`: `FieldErrorMessage[]`. Validation results; shows each distinct message. `children` replaces them.

`FieldGroup` props:

- The props of its HTML element.

`FieldLabel` props:

- The props of its HTML element.

`FieldLegend` props:

- `variant`: `"label" | "legend"`. `label` sizes the legend like a field label, for a fieldset inside a form.

`FieldSet` props:

- The props of its HTML element.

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

## NativeSelect

A choice from a short, fixed list, built on the browser's own `<select>`, so it works with the keyboard and screen readers. Use `size="sm"` in toolbars and headers.

    h(
      kit.NativeSelect,
      { id: "status", defaultValue: "reading" },
      h(kit.NativeSelectOption, { value: "unread" }, "Unread"),
      h(kit.NativeSelectOption, { value: "reading" }, "Reading"),
      h(kit.NativeSelectOption, { value: "done" }, "Done"),
    )

`NativeSelect` props:

- `size`: `"sm" | "default"`. `sm` is shorter, for toolbars and headers.

`NativeSelectOption` props:

- The props of its HTML element.

## Textarea

A text control for several lines. It grows with its content.

    h(kit.Textarea, { id: "notes", placeholder: "What did you think of it?" })

`Textarea` props:

- The props of its HTML element.
