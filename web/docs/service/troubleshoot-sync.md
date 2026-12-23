---
description: Find where a TiddlyWiki update stopped between computers and resolve pending uploads without losing local edits.
---

# Find a missing sync update

Use the desktop **File → Sync…** panel on both devices. Start with the computer where you made the edit. A fresh timestamp on the other computer tells you when it checked the service, not whether the first computer uploaded the change.

:::warning[Keep both copies]
Save unfinished drafts and [back up each folder](../guides/back-up-wiki.md) separately before trying to reconcile different versions. Signing out removes the local sync secret key. Confirm you have another trusted device or the recovery key before signing out. Never reset keys or delete a folder to clear a pending count.
:::

## Locate the last good copy

1. On the source computer, open the saved title outside the editor. If the edit is missing here, check drafts, [version history](../guides/restore-tiddlers.md) and the active folder first.
2. Check the account on both computers. For personal sync, compare the selected wiki’s creation time. For shared work, [check membership](./troubleshoot-sharing.md) and confirm the contributor has edit access.
3. Read the pending count on the source. While changes are waiting, leave the folder available and check the [status message](./status.md). If a free round is scheduled, wait for it.
4. Once the source is up to date, open the destination wiki. Use **Sync now** when available. Check the last sync time, then search by the exact title. A filter or hidden sidebar item can conceal a saved note.
5. If both devices show different saved text, preserve both versions outside the synced folder. Coordinate with other editors, compare the bodies and fields, then make one reconciled edit from one device. Wait for it to arrive before resuming simultaneous edits.

## Verify the repair

In a wiki where you may write, add an ordinary note with a unique title and a harmless line. Check it on the second device. If both devices have write access, add a second line there and check it on the first. Remove only this test note after both edits arrive. Deletion can propagate.

If the problem persists, record the app versions, operating systems, approximate times with time zones, direction of transfer, pending counts and exact error. Use a sample title when reporting the issue. Omit note bodies, sign-in links, device codes and keys.
