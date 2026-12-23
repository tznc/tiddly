A choice from a short, fixed list, built on the browser's own `<select>`, so it works with the keyboard and screen readers. Use `size="sm"` in toolbars and headers.

```jsx
<NativeSelect id="status" defaultValue="reading">
  <NativeSelectOption value="unread">Unread</NativeSelectOption>
  <NativeSelectOption value="reading">Reading</NativeSelectOption>
  <NativeSelectOption value="done">Done</NativeSelectOption>
</NativeSelect>
```
