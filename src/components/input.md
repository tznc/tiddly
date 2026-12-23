A one-line text control. Always label it: put it in a `Field` with a `FieldLabel`, or give it an `aria-label`. A placeholder is not a label.

```jsx
<Input id="title" placeholder="Reading list" />
```

Mark a value the user must fix with `aria-invalid`, and say why in a `FieldError`. A read-only input shows a value the user can copy but not change.

```jsx
<Input id="path" readOnly value="wikis/reading-list" />
```
