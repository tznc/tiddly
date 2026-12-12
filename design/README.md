# Tiddly design system

The website (`web/`) and the app (`src/` and the wiki iframe theme) share these tokens and brand
assets, so both read as one product.

## Files

| File | Contents |
| --- | --- |
| `tokens.css` | Colour, type, space, radius and motion tokens, for the light and the dark theme. |
| `brand/logo-light.png` | The default app icon: the kitten over the lavender name tag, on paper. |
| `brand/logo-dark.png` | The dark-theme icon: the same kitten on night navy. |
| `brand/favicon.png` | The default icon at 64 px. |

## Themes

Light is the default. `data-theme="dark"` on any element switches that element and its children
to the dark theme. Without the attribute, the page follows the system setting.

## Colour

The colours come from the app icon.

| Token | Use |
| --- | --- |
| `--color-bg` | The page or window ground: paper in light, night navy in dark. |
| `--color-surface` | Cards, notes and inputs. |
| `--color-surface-2` | The sidebar and other recessed areas. |
| `--color-ink` | Text that people read. |
| `--color-muted` | Labels, dates and meta only. |
| `--color-line` | Hairlines and borders. |
| `--color-action` | The one filled button in a view, links and selected controls. Plum, from the wordmark. |
| `--color-action-ink` | Text and icons on `--color-action`. |
| `--color-accent-soft` | The active row or item, and the selection. |
| `--color-brand` | Lavender, from the name tag: brand marks and small highlights. |
| `--color-focus` | The focus ring. |
| `--color-attention`, `--color-success`, `--color-danger` | Due, done and destructive states. |

## Rules

1. Each view has one filled button, in `--color-action`. Other buttons use one secondary style.
2. Lavender marks the brand. Keep `--color-brand` and the `--lav-*` steps under 5% of a screen.
   Do not use lavender for a ground or a gradient.
3. Use `--color-muted` only for labels, dates and meta. Text that people read uses `--color-ink`.
4. Headings use Gabarito at 500. Text uses Figtree at 400 and 500. Files, keys and code use DM
   Mono. Do not use weights above 600.
5. Write labels in sentence case. Do not set text in capitals.
6. Use the space scale (`--s-1` to `--s-10`) and the radius scale (`--r-xs` to `--r-xl`) for every
   gap, padding and corner.
7. Motion uses `--dur-*` and `--ease-out`. Under reduced motion the durations are 0.

## Tests

`npm run test:scripts` checks the tokens:

- Both themes set every colour token.
- The system dark theme matches `data-theme="dark"`.
- Each text and control pair meets its contrast ratio.
