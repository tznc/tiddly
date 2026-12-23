A `Field` groups one control with its label, description and error. Put fields in a `FieldGroup` to space them evenly, and related fields in a `FieldSet` with a `FieldLegend`.

```jsx
<Field>
  <FieldLabel htmlFor="name">Name</FieldLabel>
  <Input id="name" placeholder="Reading list" aria-describedby="name-help" />
  <FieldDescription id="name-help">Shown in the sidebar.</FieldDescription>
</Field>
```

When a value is wrong, set `data-invalid` on the `Field` and `aria-invalid` on the control, and say how to fix it in a `FieldError`. The error is announced to screen readers.

```jsx
<Field data-invalid>
  <FieldLabel htmlFor="slug">Slug</FieldLabel>
  <Input id="slug" aria-invalid defaultValue="Reading List" />
  <FieldError>Use lowercase letters, digits and dashes.</FieldError>
</Field>
```

Put a switch or checkbox beside its label with `orientation="horizontal"`.

```jsx
<Field orientation="horizontal">
  <FieldLabel htmlFor="sync">Sync this wiki</FieldLabel>
  <Switch id="sync" />
</Field>
```

```jsx
<FieldSet>
  <FieldLegend>Book</FieldLegend>
  <FieldGroup>
    <Field>
      <FieldLabel htmlFor="book-title">Title</FieldLabel>
      <Input id="book-title" />
    </Field>
    <Field>
      <FieldLabel htmlFor="book-notes">Notes</FieldLabel>
      <Textarea id="book-notes" />
    </Field>
  </FieldGroup>
</FieldSet>
```
