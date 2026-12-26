# Atoms, molecules and panels

Build an interface in three steps. An atom is one kit component, such as `Input` or `Button`. A molecule joins atoms into one task, such as a labelled field. A panel joins molecules into a whole form. Build up from atoms and molecules rather than styling a new control yourself, so the plugin matches the app.

## Atom

One component on its own. Even alone, a control needs an accessible name: here, `aria-label`.

```jsx
<Input aria-label="Search books" placeholder="Search books" />
```

## Molecule: a labelled field

`Field` joins a label, a control and a description. The label names the control, and the description says what the value is for.

```jsx
<Field>
  <FieldLabel htmlFor="shelf">Shelf</FieldLabel>
  <Input id="shelf" defaultValue="Fiction" aria-describedby="shelf-help" />
  <FieldDescription id="shelf-help">Books on this shelf get the tag Fiction.</FieldDescription>
</Field>
```

## Molecule: a control and its action

A horizontal `Field` puts a control beside the button that acts on it. The input takes the free width and the button keeps its own. Put both in a form, so the Enter key adds the book too.

```jsx
function AddBook() {
  const [books, setBooks] = useState("Dune");
  const add = (event) => {
    event.preventDefault();
    setBooks(`${books}, ${event.target.elements.book.value}`);
    event.target.reset();
  };
  return (
    <form onSubmit={add}>
      <FieldGroup>
        <Field orientation="horizontal">
          <Input name="book" aria-label="Book title" placeholder="Add a book" required />
          <Button type="submit">Add</Button>
        </Field>
        <FieldDescription>Reading list: {books}</FieldDescription>
      </FieldGroup>
    </form>
  );
}

render(<AddBook />);
```

## Panel: a settings form

A `FieldSet` with a `FieldLegend` names a group of fields. Inside, a `FieldGroup` spaces them. End the form with one row of actions, the main action first.

```jsx
function ShelfSettings() {
  const [saved, setSaved] = useState(false);
  return (
    <form onSubmit={(event) => { event.preventDefault(); setSaved(true); }} onChange={() => setSaved(false)}>
      <FieldSet>
        <FieldLegend>Shelf</FieldLegend>
        <FieldDescription>How the reading list sorts and syncs this shelf.</FieldDescription>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="shelf-name">Name</FieldLabel>
            <Input id="shelf-name" defaultValue="Fiction" />
          </Field>
          <Field>
            <FieldLabel htmlFor="shelf-sort">Sort by</FieldLabel>
            <NativeSelect id="shelf-sort" defaultValue="added">
              <NativeSelectOption value="added">Date added</NativeSelectOption>
              <NativeSelectOption value="title">Title</NativeSelectOption>
            </NativeSelect>
          </Field>
          <Field orientation="horizontal">
            <FieldLabel htmlFor="shelf-sync">Sync to other devices</FieldLabel>
            <Switch id="shelf-sync" defaultChecked />
          </Field>
          <Field orientation="horizontal">
            <Button type="submit">Save</Button>
            <Button type="reset" variant="ghost">Reset</Button>
            {saved && <Badge>Saved</Badge>}
          </Field>
        </FieldGroup>
      </FieldSet>
    </form>
  );
}

render(<ShelfSettings />);
```

## Dialog: a long form

A short window can cut off a long form. Put the fields in `DialogBody`: they scroll, while the title above them and the buttons below them stay in place.

```jsx
function EditShelf() {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button>Edit shelf</Button>
      </DialogTrigger>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Edit shelf</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="dialog-shelf">Name</FieldLabel>
              <Input id="dialog-shelf" defaultValue="Fiction" />
            </Field>
            <Field>
              <FieldLabel htmlFor="dialog-note">Note</FieldLabel>
              <Textarea id="dialog-note" />
            </Field>
          </FieldGroup>
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button>Done</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

render(<EditShelf />);
```
