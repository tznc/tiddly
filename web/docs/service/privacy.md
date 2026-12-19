---
description: Understand which Tiddly data stays local, what encrypted sync stores and what becomes public when you publish.
---

# Where your wiki data goes

A local folder, an encrypted shared wiki and a published website can all originate from the same notes. They have separate access rules and update schedules.

## A local wiki

Tiddly saves changes to your [wiki folder](../concepts/wiki-folders.md) and maintains local data such as version history separately. Signing in does not automatically publish the open folder. Plugins and external tools you enable may have their own network access.

## Encrypted sync and sharing

Your device encrypts note content before upload. The service stores encrypted data and uses account and membership information to deliver changes to authorized devices. It also needs operational information such as device registrations, roles, storage usage and invitation addresses. The synced wiki display name is encrypted separately from its service address.

A linked device can read the data it receives. That is why a recovery key needs protection and why revoking access cannot withdraw copies someone already saved. Changes, including deletions, can propagate to other devices. Keep [independent backups](../guides/back-up-wiki.md).

## Public hosting

Publishing builds a separate site on your device and sends readable web files to the host. Readers need no sync keys. A note excluded by tag is left out of the rendering wiki, so a transclusion cannot retrieve its body. A sentence copied into another note, a revealing link label or a value rendered by a global macro can still disclose information.

For sensitive collections, build a separate publication wiki containing only material approved for release. Review the resulting pages outside the app. Removing a person from the private wiki leaves the public site online until you [unpublish it](./publish.md#update-or-remove-a-site).

## Optional services

[Plugin registry](./registry.md) publication distributes the contents of a plugin pack. [Hosted AI](./ai.md) processes the prompts and context you send. Review these separately from the list of tiddlers you select for a public website.
