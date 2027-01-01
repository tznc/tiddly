---
description: Look up plugin agent tool inputs for inspecting, validating, previewing, approving, exporting and reverting Tiddly user packs.
---

# Agent tools for plugin authors

These names are for an agent connected to Tiddly’s plugin tools. They are unavailable as wikitext widgets or TiddlyWiki JavaScript imports. For manual installation use [plugin review](../../guides/review-plugins.md). Check [provider privacy](../../service/ai.md) before sending source or sample data to a model.

## Inspect and edit

Use the full title, such as `$:/plugins/user/reading-queue`, for `plugin`. Use only the suffix `reading-queue` for `slug`.

| Tool | Inputs and result |
| --- | --- |
| `plugin_guide` | Omit `topic` for the index. Try `anchors`, `data` or `template:panel` for a specific guide. |
| `plugin_list` | Optional `query` filters titles, names and descriptions. Check enabled, disabled or pending status and JavaScript presence. |
| `plugin_read` | `plugin` with optional `titles` array or `type` such as `text/css`. Returns inner fields and source. |
| `plugin_write` | `slug` plus optional `name`, `description`, `tiddlers`, `remove` and `replace`. Saves a pending version and returns validation. |
| `plugin_validate` | `plugin`. Reports errors, warnings and [what the pack can do](../../guides/review-plugins.md#what-the-check-tells-you) without executing it. |

The write operation patches existing content by default. `tiddlers` maps inner names to string fields. Relative names expand under the pack. Full system titles can override existing shadows, except those of the built-in plugins (`$:/plugins/tiddly-app-…`). `remove` lists titles to drop. **`replace: true` starts from an empty pack.** Inspect existing contents and keep an export before replacing anything.

## Preview and approval

For `plugin_preview` give the agent the following input for the [reading queue](../../authoring/first-plugin.md). The preview has no access to your real notes. Use synthetic data.

```json
{
  "plugin": "$:/plugins/user/reading-queue",
  "open": "$:/plugins/user/reading-queue/card",
  "seed": {"Book A": {"tags": "Reading", "text": "Sample"}},
  "width": 390,
  "height": 844
}
```

Only `plugin` is required. The default viewport is 1280 by 800 pixels. Check the screenshot, visible text and boot errors for the expected Book A row. A preview cannot verify host services or disk persistence.

| Tool | Inputs and effects |
| --- | --- |
| `plugin_request_enable` | `plugin` opens user review and returns `approved`. Approval reloads the wiki. |
| `plugin_disable` | `plugin` and boolean `disabled`. True turns the pack off. A reload applies the change. |
| `plugin_history` | `plugin` lists saved versions, newest first. |
| `plugin_revert` | `plugin` and numeric `versionId` from history. The restored code needs review. Changes to ordinary notes remain. |
| `plugin_export` | `plugin` returns a filename and JSON for distribution. |
| `registry_search` | Optional `query` searches the signed-in registry. |
| `registry_install` | `slug` from search installs under `$:/plugins/registry/` pending review. |
| `plugin_publish` | `plugin` requests separate confirmation for public distribution. Check `published` before reporting success. |

See the [tool definitions](https://github.com/tznc/tiddly/blob/f7c5b1bc166019ce82dc113c51f3eb7d3f9e18d3/src-tauri/src/ai_tools.rs) and [registry guide](../../service/registry.md).
