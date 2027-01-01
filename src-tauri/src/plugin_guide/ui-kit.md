# UI kit overview

Tiddly ships its React components as the library module `$:/plugins/tiddly-app-ui/kit.js`. A plugin widget requires it and renders the same components as Tiddly's own plugins, so its interface matches the app's theme in light and dark mode. There is no build step: the kit gives you React and `h` (`React.createElement`), so plain JavaScript is enough.

```js
var Widget = require("$:/core/modules/widgets/widget.js").widget;
var kit = require("$:/plugins/tiddly-app-ui/kit.js");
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

NameForm.prototype.onDestroy = function () {
  if (this.unmount) this.unmount();
};

exports["name-form"] = NameForm;
```

Rules:

- Call `kit.mount(node, element)` once per DOM node the widget owns. Mounting again on the same node re-renders in place. Call the function it returns from `onDestroy`.
- Give each control an `id` and point a `FieldLabel` at it with `htmlFor`. Screen readers then read the label, and clicking the label focuses the control.
- Style with component props (`variant`, `size`, `orientation`). The theme only compiles the classes the kit uses, so arbitrary Tailwind classes in a plugin may not exist.

## Callbacks and state

Respond to clicks and typing, and save what the user enters to the wiki. Kit components take React's event props: a callback runs when the user acts, and the component re-renders when its state changes. The examples are live: edit them and the result updates.

In a widget, `node` is the DOM node the widget owns and `wiki` is `this.wiki`. Here, `wiki` keeps its tiddlers in memory and starts with one, `Reading list`.

### Handle a click

Pass a function to `onClick`. Keep state that the interface shows in `useState`, so a change re-renders the component.

    function Counter() {
      const [count, setCount] = kit.React.useState(0);
      return h(kit.Button, { onClick: () => setCount(count + 1) }, "Read ", count, " books");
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
        h(kit.Input, { id: "book", value: title, onChange: (event) => setTitle(event.target.value) }),
        h(kit.FieldDescription, null, "You typed ", title.length, " characters."),
      );
    }
    kit.mount(node, h(Title, null))

### Validate, then save to the wiki

Check the value when the user submits, not on every key. Put buttons in a horizontal `Field`, so they keep their own width. Show the problem in a `FieldError` and mark the control `aria-invalid`. When the value is good, write it with `wiki.setText`. Tiddly saves the change to disk.

    function AddBook() {
      const [title, setTitle] = kit.React.useState("");
      const [error, setError] = kit.React.useState("");
      const [list, setList] = kit.React.useState(wiki.getTiddlerText("Reading list", ""));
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
          h(kit.Field, { orientation: "horizontal" }, h(kit.Button, { type: "submit" }, "Add to reading list")),
          h(kit.FieldDescription, null, "Reading list: ", list),
        ),
      );
    }
    kit.mount(node, h(AddBook, null))

### Re-render when the wiki changes

A widget's `refresh(changedTiddlers)` runs after any tiddler changes. If a tiddler the widget shows is in `changedTiddlers`, call `kit.mount` again with the same node: it re-renders in place and keeps the state of components that stay.

## Atoms, molecules and panels

Build an interface in three steps. An atom is one kit component, such as `Input` or `Button`. A molecule joins atoms into one task, such as a labelled field. A panel joins molecules into a whole form. Build up from atoms and molecules rather than styling a new control yourself, so the plugin matches the app.

### Atom

One component on its own. Even alone, a control needs an accessible name: here, `aria-label`.

    h(kit.Input, { "aria-label": "Search books", placeholder: "Search books" })

### Molecule: a labelled field

`Field` joins a label, a control and a description. The label names the control, and the description says what the value is for.

    h(
      kit.Field,
      null,
      h(kit.FieldLabel, { htmlFor: "shelf" }, "Shelf"),
      h(kit.Input, { id: "shelf", defaultValue: "Fiction", "aria-describedby": "shelf-help" }),
      h(kit.FieldDescription, { id: "shelf-help" }, "Books on this shelf get the tag Fiction."),
    )

### Molecule: a control and its action

A horizontal `Field` puts a control beside the button that acts on it. The input takes the free width and the button keeps its own. Put both in a form, so the Enter key adds the book too.

    function AddBook() {
      const [books, setBooks] = kit.React.useState("Dune");
      const add = (event) => {
        event.preventDefault();
        setBooks(`${books}, ${event.target.elements.book.value}`);
        event.target.reset();
      };
      return h(
        "form",
        { onSubmit: add },
        h(
          kit.FieldGroup,
          null,
          h(
            kit.Field,
            { orientation: "horizontal" },
            h(kit.Input, { name: "book", "aria-label": "Book title", placeholder: "Add a book", required: true }),
            h(kit.Button, { type: "submit" }, "Add"),
          ),
          h(kit.FieldDescription, null, "Reading list: ", books),
        ),
      );
    }
    kit.mount(node, h(AddBook, null))

### Panel: a settings form

A `FieldSet` with a `FieldLegend` names a group of fields. Inside, a `FieldGroup` spaces them. End the form with one row of actions, the main action first.

    function ShelfSettings() {
      const [saved, setSaved] = kit.React.useState(false);
      return h(
        "form",
        {
          onSubmit: (event) => {
            event.preventDefault();
            setSaved(true);
          },
          onChange: () => setSaved(false),
        },
        h(
          kit.FieldSet,
          null,
          h(kit.FieldLegend, null, "Shelf"),
          h(kit.FieldDescription, null, "How the reading list sorts and syncs this shelf."),
          h(
            kit.FieldGroup,
            null,
            h(
              kit.Field,
              null,
              h(kit.FieldLabel, { htmlFor: "shelf-name" }, "Name"),
              h(kit.Input, { id: "shelf-name", defaultValue: "Fiction" }),
            ),
            h(
              kit.Field,
              null,
              h(kit.FieldLabel, { htmlFor: "shelf-sort" }, "Sort by"),
              h(
                kit.NativeSelect,
                { id: "shelf-sort", defaultValue: "added" },
                h(kit.NativeSelectOption, { value: "added" }, "Date added"),
                h(kit.NativeSelectOption, { value: "title" }, "Title"),
              ),
            ),
            h(
              kit.Field,
              { orientation: "horizontal" },
              h(kit.FieldLabel, { htmlFor: "shelf-sync" }, "Sync to other devices"),
              h(kit.Switch, { id: "shelf-sync", defaultChecked: true }),
            ),
            h(
              kit.Field,
              { orientation: "horizontal" },
              h(kit.Button, { type: "submit" }, "Save"),
              h(kit.Button, { type: "reset", variant: "ghost" }, "Reset"),
              saved && h(kit.Badge, null, "Saved"),
            ),
          ),
        ),
      );
    }
    kit.mount(node, h(ShelfSettings, null))

### Dialog: a long form

A short window can cut off a long form. Put the fields in `DialogBody`: they scroll, while the title above them and the buttons below them stay in place.

    function EditShelf() {
      return h(
        kit.Dialog,
        null,
        h(kit.DialogTrigger, { asChild: true }, h(kit.Button, null, "Edit shelf")),
        h(
          kit.DialogContent,
          { "aria-describedby": void 0 },
          h(kit.DialogHeader, null, h(kit.DialogTitle, null, "Edit shelf")),
          h(
            kit.DialogBody,
            null,
            h(
              kit.FieldGroup,
              null,
              h(
                kit.Field,
                null,
                h(kit.FieldLabel, { htmlFor: "dialog-shelf" }, "Name"),
                h(kit.Input, { id: "dialog-shelf", defaultValue: "Fiction" }),
              ),
              h(
                kit.Field,
                null,
                h(kit.FieldLabel, { htmlFor: "dialog-note" }, "Note"),
                h(kit.Textarea, { id: "dialog-note" }),
              ),
            ),
          ),
          h(kit.DialogFooter, null, h(kit.DialogClose, { asChild: true }, h(kit.Button, null, "Done"))),
        ),
      );
    }
    kit.mount(node, h(EditShelf, null))

## Best practices

These rules keep a plugin's interface consistent with Tiddly and usable with a keyboard and a screen reader.

### Labels and text

- Give every control a label: a `FieldLabel` pointed at its `id`, or an `aria-label` when there is no room for visible text. A placeholder disappears as the user types, so it is not a label.
- Write labels as short nouns in sentence case: "Due date", not "Please Enter The Due Date".
- Put help in a `FieldDescription` under the control, and link it with `aria-describedby`.

### Errors

- Validate when the user submits or leaves the field, not on every key.
- Say what to do, not what went wrong: "Use lowercase letters, digits and dashes", not "Invalid slug".
- Mark the `Field` with `data-invalid` and the control with `aria-invalid`, and put the message in a `FieldError`. Screen readers announce it.

### Actions

- Give a form one main action, first in its row. Use `variant="ghost"` for the others.
- Name a button by what it does: "Add to reading list", not "OK".
- Submit with a real `<form onSubmit>` and a `type="submit"` button, so the Enter key works.

### Layout and style

- Stack fields with `FieldGroup`. Put a switch, a checkbox or a row of buttons in a horizontal `Field`.
- Use `size="sm"` controls only in toolbars and headers.
- Style with the components' props. The theme compiles only the classes the kit uses, so other Tailwind classes may do nothing in a plugin.
- Do not set colours. The kit follows the user's theme in light and dark mode.

### Widgets

- Mount once per DOM node with `kit.mount`, and unmount from `onDestroy`.
- Keep what the user is typing in component state. Write to the wiki when they save, not on every key: each write is a save to disk.

## Field

A `Field` groups one control with its label, description and error. Put fields in a `FieldGroup` to space them evenly, and related fields in a `FieldSet` with a `FieldLegend`.

    h(
      kit.Field,
      null,
      h(kit.FieldLabel, { htmlFor: "name" }, "Name"),
      h(kit.Input, { id: "name", placeholder: "Reading list", "aria-describedby": "name-help" }),
      h(kit.FieldDescription, { id: "name-help" }, "Shown in the sidebar."),
    )

When a value is wrong, set `data-invalid` on the `Field` and `aria-invalid` on the control, and say how to fix it in a `FieldError`. The error is announced to screen readers.

    h(
      kit.Field,
      { "data-invalid": true },
      h(kit.FieldLabel, { htmlFor: "slug" }, "Slug"),
      h(kit.Input, { id: "slug", "aria-invalid": true, defaultValue: "Reading List" }),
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
        h(kit.Field, null, h(kit.FieldLabel, { htmlFor: "book-title" }, "Title"), h(kit.Input, { id: "book-title" })),
        h(kit.Field, null, h(kit.FieldLabel, { htmlFor: "book-notes" }, "Notes"), h(kit.Textarea, { id: "book-notes" })),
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

- `size`: `"sm" | "default"`. `sm` has smaller text, for toolbars and headers.

`NativeSelectOption` props:

- The props of its HTML element.

## Textarea

A text control for several lines. It grows with its content.

    h(kit.Textarea, { id: "notes", placeholder: "What did you think of it?" })

`Textarea` props:

- The props of its HTML element.
