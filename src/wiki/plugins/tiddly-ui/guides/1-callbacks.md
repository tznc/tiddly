# Callbacks and state

Respond to clicks and typing, and save what the user enters to the wiki. Kit components take React's event props: a callback runs when the user acts, and the component re-renders when its state changes. The examples are live: edit them and the result updates.

In a widget, `node` is the DOM node the widget owns and `wiki` is `this.wiki`. Here, `wiki` keeps its tiddlers in memory and starts with one, `Reading list`.

## Handle a click

Pass a function to `onClick`. Keep state that the interface shows in `useState`, so a change re-renders the component.

```jsx
function Counter() {
  const [count, setCount] = useState(0);
  return <Button onClick={() => setCount(count + 1)}>Read {count} books</Button>;
}

render(<Counter />);
```

## Read and write a value

A controlled input takes its `value` from state and reports each change through `onChange`. Read the new text from `event.target.value`.

```jsx
function Title() {
  const [title, setTitle] = useState("Dune");
  return (
    <Field>
      <FieldLabel htmlFor="book">Book</FieldLabel>
      <Input id="book" value={title} onChange={(event) => setTitle(event.target.value)} />
      <FieldDescription>You typed {title.length} characters.</FieldDescription>
    </Field>
  );
}

render(<Title />);
```

## Validate, then save to the wiki

Check the value when the user submits, not on every key. Put buttons in a horizontal `Field`, so they keep their own width. Show the problem in a `FieldError` and mark the control `aria-invalid`. When the value is good, write it with `wiki.setText`. Tiddly saves the change to disk.

```jsx
function AddBook() {
  const [title, setTitle] = useState("");
  const [error, setError] = useState("");
  const [list, setList] = useState(wiki.getTiddlerText("Reading list", ""));
  const save = (event) => {
    event.preventDefault();
    if (!title.trim()) return setError("Enter a title.");
    const next = list ? `${list}, ${title.trim()}` : title.trim();
    wiki.setText("Reading list", "text", undefined, next);
    setList(next);
    setTitle("");
    setError("");
  };
  return (
    <form onSubmit={save}>
      <FieldGroup>
        <Field data-invalid={!!error}>
          <FieldLabel htmlFor="new-book">New book</FieldLabel>
          <Input id="new-book" value={title} aria-invalid={!!error} onChange={(event) => setTitle(event.target.value)} />
          <FieldError>{error || null}</FieldError>
        </Field>
        <Field orientation="horizontal">
          <Button type="submit">Add to reading list</Button>
        </Field>
        <FieldDescription>Reading list: {list}</FieldDescription>
      </FieldGroup>
    </form>
  );
}

render(<AddBook />);
```

## Re-render when the wiki changes

A widget's `refresh(changedTiddlers)` runs after any tiddler changes. If a tiddler the widget shows is in `changedTiddlers`, call `kit.mount` again with the same node: it re-renders in place and keeps the state of components that stay.
