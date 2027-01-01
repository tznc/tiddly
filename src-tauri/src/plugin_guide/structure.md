# Plugin structure

A pack is one tiddler:

    title: $:/plugins/user/<slug>
    type: application/json
    plugin-type: plugin
    plugin-priority: 100
    name, description, version

Its text is `{"tiddlers": {"<title>": {fields...}, ...}}`. `plugin_write` builds this for you:
pass `tiddlers` keyed by title. A title without `$:/` is relative to the pack (`page` becomes
`$:/plugins/user/<slug>/page`).

Inner tiddlers become *shadow tiddlers*. A real tiddler with the same title wins over a
shadow, so users can still edit things.

Kinds of inner tiddler:
- Wikitext (`text/vnd.tiddlywiki`, the default): views, templates, sidebar tabs, buttons.
- Stylesheets: `type: text/css`, `tags: $:/tags/Stylesheet`.
- JavaScript modules: `type: application/javascript` and a `module-type` (`widget`,
  `filteroperator`, `macro`, `startup`, `library`, ...). Modules are CommonJS: use `exports`
  and `require`. They load only at boot, so a change needs approval and a reload.
- Config/data tiddlers.

Overriding a built-in tiddler: include an inner tiddler with the built-in's exact title (for
example a built-in plugin's template or stylesheet). `plugin-priority: 100` makes your shadow
win over the built-in pack. Prefer anchors and CSS hooks (topic `anchors`) over replacing whole
templates: a replaced template stops getting fixes from app upgrades.

A slug cannot start with `tiddly-app-`: those names are reserved for the built-in plugins. A
built-in pack is `$:/plugins/tiddly-app-<name>`; the tiddlers inside it, which you can override,
are `$:/plugins/tiddly-<name>/...`.

You cannot override `$:/core/modules/*`, `$:/boot/*`, `$:/plugins/tauri-shim/*`, approval
or plugin-disable config, or another user plugin's tiddlers.

UI hooks by tag (wikitext tiddlers tagged with these appear in the UI):
- `$:/tags/SideBar` — sidebar tab (`caption` field is the tab label).
- `$:/tags/ViewToolbar` — button on each tiddler's toolbar.
- `$:/tags/PageControls` — page-level button.
- `$:/tags/Stylesheet` — CSS.
- `$:/tags/Macro` / `$:/tags/Global` — global macros/procedures.
