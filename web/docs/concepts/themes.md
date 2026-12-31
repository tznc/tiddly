---
title: "TiddlyWiki themes in Tiddly"
sidebar_label: Themes
description: "How Tiddly themes work, and how to write one with styles, layouts and light or dark color schemes."
---

# TiddlyWiki themes in Tiddly

A theme in Tiddly is a TiddlyWiki theme plugin: a plugin tiddler with `plugin-type: theme`. The tiddler `$:/theme` holds the title of the active theme. Tiddly ships three themes: Tiddly (`$:/themes/tiddly-theme`), and TiddlyWiki's own Snow White and Vanilla.

You choose a look in **Settings › Appearance**, under **Style**. One list holds every theme and every style of a theme. A theme that you install adds a card for itself and one for each of its styles. If the active theme has layouts, the page lists them below.

Under **Notes**, the same page sets how notes open: **Top** (the default) puts the note you open first, **Bottom** adds it at the end, as TiddlyWiki does, and **Focused** shows one note at a time. The choice is saved in the wiki. A change of style keeps every open note.

## The Tiddly theme

The Tiddly theme supports light and dark mode. It offers five styles:

- Tiddly, the default
- Nord
- Solarized
- Mono
- Sepia

## TiddlyWiki's themes

Snow White and Vanilla use TiddlyWiki's own colors and your system font, in light and dark mode. The header, the sidebar and the command menu stay. The two themes share their colors and type. Snow White adds shadows, and Vanilla is flat.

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
| `tiddly-preview` | Four colors for the preview in **Settings › Appearance**: background, surface, text, accent |
| `dependents` | Themes to load under yours, for example `$:/themes/tiddly-theme` to start from the Tiddly look |

### The app layout

The header, the sidebar and the command menu come from the plugin `$:/plugins/tiddly-layout`, not from a theme. They show under every theme.

To start from an existing look, name that theme in the `dependents` field. TiddlyWiki then loads it under yours, and your stylesheets change its look.

To replace the whole page, put your own `$:/core/ui/PageTemplate` in the theme.

### Color schemes

The `tiddly-color-schemes` field lists the color schemes your theme supports:

- `light dark`: Tiddly follows the user's choice under **Mode** in **Settings › Appearance**: light, dark or system.
- `dark`: Tiddly always uses dark mode and turns **Mode** off.
- `light`: Tiddly always uses light mode and turns **Mode** off.

A theme without the field supports light mode only. In dark mode, the `html` element has the class `dark` and the attribute `data-theme="dark"`. Write your dark rules against `html.dark`.

### Preview colors

The `tiddly-preview` field sets the colors that **Settings › Appearance** shows on the theme's card, for example `#1d1a24 #272331 #e9e2f2 #bb99ff`. Write exactly four hex colors, in this order: background, surface, text, accent. Tiddly shows no preview for any other value.

A style can have its own `tiddly-preview` field. A style without one uses the theme's.

### Styles

A style is a set of CSS rules that the user can select on top of your theme. Each style is a tiddler inside the plugin with these fields:

| Field | Value |
| --- | --- |
| `title` | A title under the theme, for example `$:/themes/you/dusk/styles/ember` |
| `tags` | `$:/tags/Tiddly/ThemeStyle` |
| `type` | `text/css` |
| `caption` | The name in **Settings › Appearance** |
| `description` | One line under the name |
| `tiddly-preview` | Optional. The style's own preview colors |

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

This theme is dark only, builds on the Tiddly theme, and offers one style and one layout. Save it as a `.tid` file and drop it on the Tiddly window.

```text
title: $:/themes/you/dusk
type: application/json
plugin-type: theme
name: Dusk
description: Low light for late reading.
tiddly-color-schemes: dark
tiddly-preview: #1d1a24 #272331 #e9e2f2 #bb99ff
dependents: $:/themes/tiddly-theme

{"tiddlers":{
"$:/themes/you/dusk/base":{"title":"$:/themes/you/dusk/base","tags":"$:/tags/Stylesheet","type":"text/css","text":"body.tc-body { background: #1d1a24; color: #e9e2f2; }"},
"$:/themes/you/dusk/styles/ember":{"title":"$:/themes/you/dusk/styles/ember","tags":"$:/tags/Tiddly/ThemeStyle","type":"text/css","caption":"Ember","description":"Warm orange accents.","tiddly-preview":"#1d1a24 #272331 #e9e2f2 #f29d52","text":"body.tc-body a { color: #f29d52; }"},
"$:/themes/you/dusk/layouts/focus":{"title":"$:/themes/you/dusk/layouts/focus","tags":"$:/tags/Layout","name":"Focus","description":"Only the story river.","text":"<$transclude tiddler=\"$:/core/ui/PageTemplate/story\"/>"}
}}
```
