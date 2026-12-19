---
description: Sign in to Tiddly desktop, check the active sync account, review subscription controls and prepare to sign out safely.
---

# Manage your Tiddly service account

You can work on local wiki folders without signing in. In a desktop build with hosted services, open **File → Sync…** to manage the account used for private sync.

## Confirm sign-in

1. Choose **Continue with Google**. Select the account that owns the wiki or received the invitation.
2. Finish the browser prompt and return to the same Tiddly installation. Allow the browser to reopen Tiddly if prompted. Never paste the return URL into a support ticket.
3. Check which step appears. A key setup prompt means the app still needs access to encrypted data. For an existing account use [device linking or recovery](./devices.md). For a new collection follow [first-time sync](./sync.md).

If the app is still asking you to finish sign-in, check that you returned to the device where you began. If you expected existing wikis but see only **Turn on sync for this wiki**, pause. A failed list request can look like an empty account. Check connectivity and reopen Sync before creating another collection.

## Review a subscription

For a linked wiki, **Manage subscription** opens the account’s billing portal. A [plan limit](./status.md) can show **Subscribe** or **Upgrade** instead. Check the signed-in account and the terms shown there before confirming a change. If the portal fails to open, check the connection and any existing confirmation before trying again.

Signing out of the client does not cancel billing. An AI provider configured with your own key has its own account and [usage terms](./ai.md).

## Before switching accounts

1. Finish edits. Check pending uploads and make a [local backup](../guides/back-up-wiki.md).
2. Confirm you can recover access from another linked device or your saved recovery key. **Sign out removes this device’s local sync secret key.**
3. Select **Sign out** in the Sync panel. Check that the sign-in prompt returns. Use a separate folder when joining a different account’s collection.

Signing out leaves local files on the computer. To stop future access on another device, use [Unlink](./devices.md#remove-a-lost-device). To take down a public copy, [unpublish it](./publish.md#update-or-remove-a-site).
