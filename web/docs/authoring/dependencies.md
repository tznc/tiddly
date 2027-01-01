---
description: Test a TiddlyWiki plugin with a missing Tiddly module, provide a core fallback and check stored fields after disabling the pack.
---

# Make a plugin work without optional modules

A reading dashboard can still show books when the Org-mode plugin is off. Put the basic query in a core-only view and add task controls separately. A user who installs only the view can then read the same data.

## Start with a portable view

Use the [two sample books](./first-plugin.md#prepare-two-notes) in a disposable wiki. Create an ordinary wikitext tiddler with this body.

```text
<$list filter="[tag[Reading]sort[title]]">
  <$link/> <$view field="priority"/>
  <$list filter="[[widget]modules[]match[$:/plugins/tiddly-app-org/org.js]]" variable="provider" emptyMessage="Org-mode unavailable">
    <$button>Change priority<$action-cyclepriority $tiddler=<<currentTiddler>>/></$button>
  </$list><br/>
</$list>
```

The inner list binds the module title to `provider`. The current title stays on the outer book. The check finds a module by title. It cannot verify a particular export or a running native service.

## Run the same view twice

| Setup | Expected result |
| --- | --- |
| Org-mode enabled, no priorities | Two buttons. Click the first once. Only the first book gains `A`. |
| Org-mode disabled, wiki reloaded | Both links remain. The first book still shows `A`. Each button is replaced by Org-mode unavailable. |
| Org-mode enabled again | Click the first button three more times to return through B and C to an absent priority. |

Use [Settings → Plugins](../guides/review-plugins.md) to restore the original configuration after testing. If a button seems successful but nothing changes, check the [action’s target rules](../reference/plugins/tiddly-org.md#action-cyclepriority).

## Ship the integration

Static review examines widget names even inside a conditional. If the validator flags an unavailable widget, keep the core view in the main pack and put the button in a separate contribution that requires Org-mode. State the dependency at installation. Supply a core-only view for [public pages](../service/published-pages.md).

For a host service such as [Version history](../reference/plugins/tiddly-history.md), test the actual operation in the desktop client before advertising support. A matching module title alone cannot establish access to a local database.
