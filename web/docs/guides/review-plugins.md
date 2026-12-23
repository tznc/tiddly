---
description: "Inspect a TiddlyWiki plugin pack, approve its exact contents and recover from a startup failure."
---

# Review and enable plugins

Use a [working copy](./back-up-wiki.md) when testing imported code. Check [compatibility](../reference/compatibility.md) for server dependencies and look up any required [built-in widgets](../reference/plugins/index.md).

1. [Import the pack](./import-tiddlers.md). A recognized plugin stays off pending review.
2. Choose **Review** from the notification or open **Settings → Plugins** and select **Review** beside the pack.
3. Check the title, source, JavaScript modules, replaced tiddlers and flagged capabilities. A stylesheet pack requesting network or native access deserves investigation. Leave it disabled if you cannot account for a capability.
4. If you trust this exact version, choose **Approve and reload**. Reopen a page that depends on it and check the expected widget, filter or stylesheet.
5. In **Settings → Plugins**, disable the pack to compare behavior. Changed contents need a new review.

## If the wiki fails to start

Tiddly restarts in safe mode when an installed plugin throws an error at startup. A bar at the top says so, and all installed plugins are off. Choose **Open plugin settings**, turn off the plugin you added or changed last, then choose **Restart normally**. If startup still fails, reopen your clean working copy and test the packs individually.

If the wiki starts but the widget is missing, verify its module title and dependencies. A real tiddler with the same title as a packaged shadow can mask an update. See [plugin structure](../reference/plugin-api/plugin-packs.md).
