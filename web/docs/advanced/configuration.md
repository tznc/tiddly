---
description: Audit TiddlyWiki system tiddlers, distinguish configuration from temporary state and document settings before moving a wiki.
---

# Audit system configuration

System titles start with `$:/`. The prefix groups many different things, including settings, templates and runtime state. Importing every system tiddler into a new environment can replace essential controls.

## Inventory the overrides you own

```text
<$list filter="[all[tiddlers]prefix[$:/config/]!has[draft.of]sort[title]]">
  <$link/><br/>
</$list>
```

This lists stored configuration titles. It excludes settings that exist only as shadows. For those, start with the [override audit](./shadows.md) and compare defaults in a clean wiki.

| Title | What to check before moving |
| --- | --- |
| `$:/SiteTitle` | Visible wiki name, including in published output |
| `$:/DefaultTiddlers` | Startup selection and whether the targets still exist |
| `$:/StoryList` | Currently open notes in the story |
| `$:/config/Navigation/openLinkFrom…` | Where notes open. **Settings › Appearance** writes both, and `$:/config/Tiddly/FocusedNote` |
| `$:/config/tiddly/MarkdownStorage` | Whether future saves may change file format |
| `$:/state/…` | Temporary selections used by controls |

## Reapply settings one at a time

Record the setting, current value, owner and visible effect. In a disposable copy, change just one value and reopen the wiki. Keep the original value for rollback. Reinstall plugins using the target's review flow. Never transport approval state as a shortcut to enabling code.

See [wiki folders](../concepts/wiki-folders.md) for the boundary between wiki configuration and the application database.
