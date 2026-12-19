---
description: "Scope plugin styles using anchor names and stable parts of the Tiddly interface."
---

# Theme and CSS hooks

Give a stylesheet tiddler type `text/css` and tag `$:/tags/Stylesheet`. Scope selectors to your own classes or the named attributes below. Generated component class names can change across releases.

| Selector | Matches |
| --- | --- |
| `[data-tiddly-anchor="sidebar-nav"]` | Navigation contributions |
| `[data-tiddly-part="sidebar:calendar"]` | Calendar navigation item |
| `[data-tiddly-part="header:search"]` | Search area |
| `[data-tiddly-part="inbox:item"]` | Inbox row with `data-tiddly-title` |
| `[data-tiddly-part="board:card"]` | Board card with `data-tiddly-status` |

## Theme variables

Use `--card` and `--card-foreground` for panels, `--primary` and `--primary-foreground` for actions, and `--border` and `--ring` for boundaries and focus. The app switches values with the `dark` class on the root HTML element. Use `var(--radius-lg)` for the panel radius.

## Example

```css
[data-tiddly-anchor="sidebar-nav"] .reading-link {
  font-weight: 600;
  text-decoration: underline;
}
```

Set `class="reading-link"` on your [sidebar contribution](./anchors.md). Check both light and dark themes and keyboard focus. Hiding a control with CSS leaves the underlying feature enabled.


[Built-in plugin API reference](../plugins/index.md)
