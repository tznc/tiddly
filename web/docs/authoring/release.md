---
description: Debug TiddlyWiki plugin packs, test updates against user overrides and distribute a reviewable release.
---

# Test and distribute a plugin

Start in a disposable folder with the minimum required plugins enabled. Keep a second copy containing the previous version and representative user data.

## Run a release check

1. Inspect the outer title, version, content type and JSON. Match every inner key to its `title`. Check the [plugin namespace](../reference/plugin-api/plugin-packs.md) and avoid protected boot, core module and approval tiddlers.
2. [Import and review](../guides/review-plugins.md) the candidate. Confirm the listed JavaScript, shadow overrides and capabilities match what the release needs. Never put credentials or approval settings in a pack.
3. Exercise one empty, one populated and one missing target. Check that unrelated notes remain unchanged. Reload and verify saved fields.
4. Disable an optional dependency and check the fallback. Disable your own pack and confirm its UI disappears while ordinary data remains.
5. Import the update over the old version in the second copy. Keep the same pack title, increment the version and review again. Test an existing local shadow override.

## Diagnose a failure

| Symptom | Check first |
| --- | --- |
| Import creates ordinary notes | Inspect the outer `plugin-type` and serialized `text`. An inner map alone is incomplete. |
| Unknown widget | Match the export key and `module-type`, then check dependencies and reload. |
| Button edits the wrong note | Inspect `currentTiddler` inside nested lists. Pass an explicit title or bind an outer variable. |
| Stale widget | Check `computeAttributes()` and [refresh dependencies](./widget.md). |
| Corrected template stays unchanged | Look for a real tiddler overriding the shadow. |
| Startup failure | Use [safe mode recovery](../guides/review-plugins.md#if-the-wiki-fails-to-start) and return to the known-good copy. |

## Hand off the release

Distribute the outer `.tid` or a TiddlyWiki JSON export of that pack. Include its license, tested versions, dependencies, data fields changed, setup steps and how to disable it. Keep the prior package available for rollback. Reverting code does not undo a data migration. Provide a separate recovery procedure if the release changes stored content.

To share publicly, see [publish a user plugin to the registry](../service/registry.md#share-a-plugin-you-wrote).
