---
sidebar_position: 2
description: "How Tiddly themes work, and how to write one with styles, layouts and light or dark color schemes."
---

# Themes

A theme in Tiddly is a TiddlyWiki theme plugin: a plugin tiddler with `plugin-type: theme`. The tiddler `$:/theme` holds the title of the active theme. Tiddly ships one built-in theme, Tiddly, with the title `$:/themes/tiddly-theme`.

You choose a theme in **Settings › Appearance**. The same page lists the styles and layouts of the active theme.

## The Tiddly theme

The Tiddly theme supports light and dark mode. It offers five styles:

- Default
- Nord
- Solarized
- Mono
- Sepia

## Installing a theme

1. Install a theme from **Settings › Plugins › Browse plugins**, or drop its file on the window.
2. Tiddly loads a new theme only after you review it. If the review does not open, select **Review** next to the theme in **Settings › Plugins**.
3. Read the review. Plugin code can run on your computer.
4. Select **Approve and reload**. Tiddly makes the theme active and reloads the wiki.

To go back to the built-in theme, select **Tiddly** in **Settings › Appearance**.

## Writing a theme

A theme plugin can contain stylesheets, styles, layouts and any other tiddlers a TiddlyWiki plugin can contain. Tiddly reads these fields of the plugin tiddler:

| Field | Value |
| --- | --- |
| `title` | The theme's title, for example `$:/themes/you/dusk` |
| `plugin-type` | `theme` |
| `name` | The name in **Settings › Appearance** |
| `description` | One line under the name |
| `tiddly-color-schemes` | `light`, `dark`, or `light dark` |
| `dependents` | `$:/themes/tiddly-theme`, to keep the Tiddly app layout |

### Keep the Tiddly app layout

The Tiddly theme contains the page template with the header, the sidebar and the command menu. Add `$:/themes/tiddly-theme` to the `dependents` field of your theme. TiddlyWiki then loads the Tiddly theme under yours, and your stylesheets change its look.

A theme without this field replaces the whole page. The header, the sidebar and the command menu do not show.

### Color schemes

The `tiddly-color-schemes` field lists the color schemes your theme supports:

- `light dark`: Tiddly shows the light and dark toggle, and follows the user's choice.
- `dark`: Tiddly always uses dark mode and hides the toggle.
- `light`: Tiddly always uses light mode and hides the toggle.

A theme without the field supports light mode only. In dark mode, the `html` element has the class `dark` and the attribute `data-theme="dark"`. Write your dark rules against `html.dark`.

### Styles

A style is a set of CSS rules that the user can select on top of your theme. Each style is a tiddler inside the plugin with these fields:

| Field | Value |
| --- | --- |
| `title` | A title under the theme, for example `$:/themes/you/dusk/styles/ember` |
| `tags` | `$:/tags/Tiddly/ThemeStyle` |
| `type` | `text/css` |
| `caption` | The name in **Settings › Appearance** |
| `description` | One line under the name |

The text of the tiddler is the CSS. Tiddly saves the selected style in `$:/config/tiddly/theme-style`. Tiddly applies the style only while its title starts with the title of the active theme. Do not also tag a style with `$:/tags/Stylesheet`, because TiddlyWiki would then apply it all the time.

### Layouts

A layout is a page template that replaces TiddlyWiki's standard page. Tiddly uses TiddlyWiki's own layout mechanism. Each layout is a tiddler inside the plugin with these fields:

| Field | Value |
| --- | --- |
| `tags` | `$:/tags/Layout` |
| `name` | The name in **Settings › Appearance** |
| `description` | One line under the name |

The text of the tiddler is the wikitext of the page. When the user selects a layout, Tiddly writes its title to `$:/layout`. **Standard** clears `$:/layout`.

## Example

This theme is dark only, keeps the Tiddly app layout, and offers one style and one layout. Save it as a `.tid` file and drop it on the Tiddly window.

```text
title: $:/themes/you/dusk
type: application/json
plugin-type: theme
name: Dusk
description: Low light for late reading.
tiddly-color-schemes: dark
dependents: $:/themes/tiddly-theme

{"tiddlers":{
"$:/themes/you/dusk/base":{"title":"$:/themes/you/dusk/base","tags":"$:/tags/Stylesheet","type":"text/css","text":"body.tc-body { background: #1d1a24; color: #e9e2f2; }"},
"$:/themes/you/dusk/styles/ember":{"title":"$:/themes/you/dusk/styles/ember","tags":"$:/tags/Tiddly/ThemeStyle","type":"text/css","caption":"Ember","description":"Warm orange accents.","text":"body.tc-body a { color: #f29d52; }"},
"$:/themes/you/dusk/layouts/focus":{"title":"$:/themes/you/dusk/layouts/focus","tags":"$:/tags/Layout","name":"Focus","description":"Only the story river.","text":"<$transclude tiddler=\"$:/core/ui/PageTemplate/story\"/>"}
}}
```
