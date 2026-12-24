---
description: "Inspect a TiddlyWiki plugin pack, approve its exact contents and recover from a startup failure."
---

# Review and enable plugins

Use a [working copy](./back-up-wiki.md) when testing imported code. Check [compatibility](../reference/compatibility.md) for server dependencies and look up any required [built-in widgets](../reference/plugins/index.md).

1. Choose **Settings → Plugins → Add from file** and pick the pack’s `.json` or `.tid` file, or [drop it on the app](./import-tiddlers.md). A recognized plugin stays off pending review.
2. Choose **Review** from the notification or open **Settings → Plugins** and select **Review** beside the pack. The list shows a short result of the check beside each pack that waits for review.
3. Read the result of the check, described below. Open **Details** for the place in the code, the JavaScript modules and the replaced tiddlers. A stylesheet pack that connects to the internet deserves investigation. Leave the pack off if you cannot account for something it can do.
4. If you trust this exact version, choose **Approve and reload**. When the check found warning signs or could not read the pack, tick **I understand and trust this plugin** first. Reopen a page that depends on it and check the expected widget, filter or stylesheet.
5. In **Settings → Plugins**, disable the pack to compare behavior. Changed contents need a new check and a new review.

## What the check tells you

Tiddly reads a pack before you approve it. The check runs on your device. It does not run the pack or send its code anywhere.

| Result | Meaning |
| --- | --- |
| **No warning signs found** | The check found nothing to report. |
| **Can do these things** | Abilities that many plugins need, such as connecting to the internet or changing notes. The site names appear when the code states them. |
| **Warning signs found** | Something rare in an ordinary plugin: code made from text, hidden code, access to Tiddly's own controls, a change to how notes are saved, or code loaded from another site. |
| **This plugin could not be checked** | The pack is too large, took too long, or holds code the check cannot read. |

The check can miss things, and no result proves that a plugin is harmless. Some well-known plugins show warning signs because of how they work. Your approval is the protection: a pack does not run until you approve it, so approve only a pack whose source you trust.

## If the wiki fails to start

When an installed plugin throws an error at startup, Tiddly turns that plugin off and restarts. When a plugin freezes the app, the next start turns off the plugins that are new or changed since the last good start. A bar at the top names them.

If the wiki still does not start, or Tiddly cannot tell which plugin is at fault, it starts in safe mode with all installed plugins off. Choose **Open plugin settings**, turn off the plugin you added or changed last, then choose **Restart normally**. If startup still fails, reopen your clean working copy and test the packs individually.

If the wiki starts but the widget is missing, verify its module title and dependencies. A real tiddler with the same title as a packaged shadow can mask an update. See [plugin structure](../reference/plugin-api/plugin-packs.md).
