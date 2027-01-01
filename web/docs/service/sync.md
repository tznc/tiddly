---
description: Set up encrypted sync for a local TiddlyWiki folder and verify that a second computer joins the same wiki.
---

# Sync a wiki between devices

Start on the device with the complete wiki. [Make a backup](../guides/back-up-wiki.md) and check the active wiki title. Choose a single sync method for this folder so another tool cannot overwrite incoming changes.

## Connect the first device

1. Open **File → Sync…** and choose **Continue with Google**. Complete sign-in in your browser and return to Tiddly.
2. For a new sync account, choose **Create keys**. Save your recovery key somewhere you can access if you lose this device, such as a password manager. Confirm **I saved my recovery key**. If you already sync elsewhere, use [device linking](./devices.md) instead.
3. Choose **Turn on sync for this wiki**. If the account already has synced wikis and this is a different collection, choose **Upload as a new synced wiki**.
4. Check the status. **Sync is on** with changes waiting means there is still work to upload. Wait for **Up to date** before using another device to check the result.

## Join from the second computer

1. Open a new, dedicated folder in Tiddly. Avoid using a folder of unrelated notes.
2. Open Sync, sign in with the same account and [link this device](./devices.md).
3. Select **Synced wiki created** with the matching creation date and time. **Upload as a new synced wiki** would create another collection.
4. When sync finishes, search for a distinctive note from the first computer. Add a line to a disposable note on the second computer, then confirm the change arrives on the first.

If the list is unexpectedly empty, check the account and connection before uploading anything. For a pending change, see [sync status](./status.md). Signing in and linking a device establish access. Each open folder still needs its own wiki selection.

## Notes with the same title

Two devices can each create a note with the same title before they sync, such as a journal day. Tiddly then keeps the newer text under the title. It keeps the other text in a new note named `Title (saved copy 1a2b3c4d)`. Move what you need into one note and delete the copy.

[Trace a missing change across two devices](./troubleshoot-sync.md).
