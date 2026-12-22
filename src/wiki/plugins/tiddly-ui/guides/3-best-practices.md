# Best practices

These rules keep a plugin's interface consistent with Tiddly and usable with a keyboard and a screen reader.

## Labels and text

- Give every control a label: a `FieldLabel` pointed at its `id`, or an `aria-label` when there is no room for visible text. A placeholder disappears as the user types, so it is not a label.
- Write labels as short nouns in sentence case: "Due date", not "Please Enter The Due Date".
- Put help in a `FieldDescription` under the control, and link it with `aria-describedby`.

## Errors

- Validate when the user submits or leaves the field, not on every key.
- Say what to do, not what went wrong: "Use lowercase letters, digits and dashes", not "Invalid slug".
- Mark the `Field` with `data-invalid` and the control with `aria-invalid`, and put the message in a `FieldError`. Screen readers announce it.

## Actions

- Give a form one main action, first in its row. Use `variant="ghost"` for the others.
- Name a button by what it does: "Add to reading list", not "OK".
- Submit with a real `<form onSubmit>` and a `type="submit"` button, so the Enter key works.

## Layout and style

- Stack fields with `FieldGroup`. Put a switch, a checkbox or a row of buttons in a horizontal `Field`.
- Use `size="sm"` controls only in toolbars and headers.
- Style with the components' props. The theme compiles only the classes the kit uses, so other Tailwind classes may do nothing in a plugin.
- Do not set colours. The kit follows the user's theme in light and dark mode.

## Widgets

- Mount once per DOM node with `kit.mount`, and unmount from `removeChildDomNodes`.
- Keep what the user is typing in component state. Write to the wiki when they save, not on every key: each write is a save to disk.
