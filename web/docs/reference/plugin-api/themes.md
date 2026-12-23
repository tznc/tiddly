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


## Additional named parts

| Part | Available suffixes or values |
| --- | --- |
| `sidebar:` | `home`, `inbox`, `review`, `journal`, `all`, `calendar`, `zettelkasten`, `trees`, `canvas`, `workflows`, `workshop`, `board`, `trash`, `settings`; `reminders` only while the Calendar plugin is off |
| `header:` | `controls`, `search` |
| `inbox:` | `tabs`, `count`, `list`, `item` |
| `board:column:` | `todo`, `running`, `needs-input`, `done` |

Combine the prefix and one suffix, for example `[data-tiddly-part="board:column:running"]`. Check the rendered view with its plugin enabled. To order stylesheets, use `list-after` with the full title of the earlier stylesheet and inspect the winning rule in both themes. Inline properties on Inbox items can take precedence. Prefer a scoped selector and inspect the cascade before using `!important`. A [shadow override](../../advanced/shadows.md) can mask future style fixes.

[Built-in plugin API reference](../plugins/index.md)
