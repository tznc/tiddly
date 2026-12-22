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

## Callbacks and state

Kit components take React's event props. A callback runs when the user acts, and the component re-renders when its state changes. The examples are live: edit them and the result updates.

In a widget, `node` is the DOM node the widget owns and `wiki` is `this.wiki`. Here, `wiki` keeps its tiddlers in memory and starts with one, `Reading list`.

### Handle a click

Pass a function to `onClick`. Keep state that the interface shows in `useState`, so a change re-renders the component.

    function Counter() {
      const [count, setCount] = kit.React.useState(0);
      return h(
        kit.Button,
        { onClick: () => setCount(count + 1) },
        "Read ",
        count,
        " books",
      );
    }
    kit.mount(node, h(Counter, null))

### Read and write a value

A controlled input takes its `value` from state and reports each change through `onChange`. Read the new text from `event.target.value`.

    function Title() {
      const [title, setTitle] = kit.React.useState("Dune");
      return h(
        kit.Field,
        null,
        h(kit.FieldLabel, { htmlFor: "book" }, "Book"),
        h(kit.Input, {
          id: "book",
          value: title,
          onChange: (event) => setTitle(event.target.value),
        }),
        h(kit.FieldDescription, null, "You typed ", title.length, " characters."),
      );
    }
    kit.mount(node, h(Title, null))

### Validate, then save to the wiki

Check the value when the user submits, not on every key. Put buttons in a horizontal `Field`, so they keep their own width. Show the problem in a `FieldError` and mark the control `aria-invalid`. When the value is good, write it with `wiki.setText`. Tiddly saves the change to disk.

    function AddBook() {
      const [title, setTitle] = kit.React.useState("");
      const [error, setError] = kit.React.useState("");
      const [list, setList] = kit.React.useState(
        wiki.getTiddlerText("Reading list", ""),
      );
      const save = (event) => {
        event.preventDefault();
        if (!title.trim()) return setError("Enter a title.");
        const next = list ? `${list}, ${title.trim()}` : title.trim();
        wiki.setText("Reading list", "text", void 0, next);
        setList(next);
        setTitle("");
        setError("");
      };
      return h(
        "form",
        { onSubmit: save },
        h(
          kit.FieldGroup,
          null,
          h(
            kit.Field,
            { "data-invalid": !!error },
            h(kit.FieldLabel, { htmlFor: "new-book" }, "New book"),
            h(kit.Input, {
              id: "new-book",
              value: title,
              "aria-invalid": !!error,
              onChange: (event) => setTitle(event.target.value),
            }),
            h(kit.FieldError, null, error || null),
          ),
          h(
            kit.Field,
            { orientation: "horizontal" },
            h(kit.Button, { type: "submit" }, "Add to reading list"),
          ),
          h(kit.FieldDescription, null, "Reading list: ", list),
        ),
      );
    }
    kit.mount(node, h(AddBook, null))

### Re-render when the wiki changes

A widget's `refresh(changedTiddlers)` runs after any tiddler changes. If a tiddler the widget shows is in `changedTiddlers`, call `kit.mount` again with the same node: it re-renders in place and keeps the state of components that stay.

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
