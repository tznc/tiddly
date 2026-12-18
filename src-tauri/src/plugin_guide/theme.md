# Matching Tiddly's look

Use Tiddly's CSS variables so plugins match light and dark mode (the `.dark` class on
`html` switches them):

- Surfaces: `--background`, `--foreground`, `--card`, `--card-foreground`, `--popover`,
  `--muted`, `--muted-foreground`, `--accent`, `--accent-foreground`
- Actions: `--primary`, `--primary-foreground`, `--secondary`, `--secondary-foreground`,
  `--destructive`, `--success`
- Lines: `--border`, `--input`, `--ring`
- Charts: `--chart-1` ... `--chart-5`
- Shape: `--radius`, `--radius-sm|md|lg|xl`, `--shadow-sm|md|lg`
- Type: `--font-sans`, `--font-serif`, `--font-mono`; body text is 13.5px.
- Sidebar: `--sidebar`, `--sidebar-foreground`, `--sidebar-border`, `--sidebar-accent`

Example:

    .habits-grid { background: var(--card); color: var(--card-foreground);
      border: 1px solid var(--border); border-radius: var(--radius-lg); padding: 12px; }
    .habits-grid .done { background: var(--primary); color: var(--primary-foreground); }

Scope every selector under a class of your own (`.habits-...`) so you do not restyle other
parts of the app by accident. To restyle a built-in plugin, read its stylesheet with
`plugin_read {type: "text/css"}` and target its classes or its `data-tiddly-part` hooks
(topic `anchors`).
