---
description: Browse and review TiddlyWiki plugins from the Tiddly registry, export a private copy or publish a user plugin.
---

# Use the plugin registry

The registry distributes installable plugins and themes. Publishing a plugin shares its packaged contents. To share a readable copy of your notes instead, use [web publishing](./publish.md).

## Find and install a plugin

1. Open **Settings → Plugins → Browse plugins**. Search for a plugin or theme.
2. Check whether the result is from the Tiddly catalog or the community. Check the name, version and description. A JavaScript badge indicates executable code.
3. Choose **Install** and inspect the review dialog. The installed pack stays off pending review. Check the source and requested capabilities before you [approve and reload](../guides/review-plugins.md).
4. Verify the feature in a practice wiki. Disable it under **Installed plugins** if you need to isolate a problem.

## Share a plugin you wrote

For private testing, use **Export** beside the installed plugin and give the file to your tester directly. Run the [release checks](../authoring/release.md) and review the pack for private notes, settings, credentials and third-party assets before public distribution.

When signed in, open **Settings → Plugins → Installed plugins**. A user pack under `$:/plugins/user/` has a **Publish** control. Check the plugin name and version in the confirmation. Choose **Publish** only if anyone may see and install it. Existing installations cannot be recalled.

[Build a sample plugin](../authoring/first-plugin.md) if you want to inspect a complete pack before creating your own.
