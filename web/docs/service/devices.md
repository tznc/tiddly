---
description: Approve a new Tiddly device, restore access with a recovery key or unlink a lost computer.
---

# Link or remove a device

Google sign-in identifies the account. Access to encrypted notes also requires keys. A device you already trust can approve a new one.

## Approve a device

1. On the new device, sign in under **File → Sync…** and choose **I already use sync on another device**. Keep the displayed code visible.
2. On the linked device, open **Sync → Devices → Link a new device**. Enter the code from your own new device and choose **Approve**. Decline unexpected requests.
3. Wait for the new device to report that it is linked. [Select the existing synced wiki](./sync.md#join-from-the-second-computer).

## Use the recovery key

If the old computer is unavailable, choose **I already use sync on another device → Use my recovery key instead**. Enter the key you saved during setup and choose **Restore keys**. Keep that key private. A collaborator needs an [invitation](./share.md), never your recovery key.

If you have neither a linked device nor the recovery key, Tiddly cannot recover the key for you. Preserve accessible local folders and backups. Creating fresh keys cannot decrypt the old data.

## Remove a lost device

On another linked device, open **Sync → Devices**. Check the linked date carefully. Choose **Unlink** beside the lost device, then **Unlink device**. Other devices may take a moment to catch up while the wiki keys change.

Unlinking cuts off future updates. It cannot erase files or copies the device already holds. For someone else’s account, [remove their membership](./share.md#withdraw-access) instead.

**Before signing out**, confirm another trusted device or your recovery key is available. Signing out clears this device’s local sync secret key. Preserve pending edits with a [separate backup](../guides/back-up-wiki.md).
