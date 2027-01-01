---
description: Sign in to Tiddly desktop, manage your plan and billing on tiddly.app, open synced wikis from the dashboard and prepare to sign out safely.
---

# Manage your Tiddly service account

You can work on local wiki folders without signing in. In a desktop build with hosted services, open **File → Sync…** to manage the account used for private sync. **File → Settings… → Account** also signs you in and out, and lists your cloud wikis.

## Confirm sign-in

1. Choose **Continue with Google**. Select the account that owns the wiki or received the invitation.
2. Finish the browser prompt and return to the same Tiddly installation. Allow the browser to reopen Tiddly if prompted. Never paste the return URL into a support ticket.
3. Check which step appears. A key setup prompt means the app still needs access to encrypted data. For an existing account use [device linking or recovery](./devices.md). For a new collection follow [first-time sync](./sync.md).

If the app is still asking you to finish sign-in, check that you returned to the device where you began. If you expected existing wikis but see only **Turn on sync for this wiki**, pause. A failed list request can look like an empty account. Check connectivity and reopen Sync before creating another collection.

## Choose or change a plan

Plans and billing live on tiddly.app, not in the app. The plans are Free, Sync and Pro. See [tiddly.app/pricing](https://tiddly.app/pricing/) for prices and features.

1. In the Sync panel, choose **Subscribe** or **Upgrade**. The app opens the pricing page in your browser.
2. Choose monthly or yearly, then **Choose Sync** or **Choose Pro**. Sign in with the same Google account as the app.
3. Pay in Stripe Checkout. The page returns to your account, and the plan updates within a few seconds.

To change plans, update your card, see invoices or cancel, choose **Manage billing** in the Sync panel. The app opens [tiddly.app/account](https://tiddly.app/account/). The **Plan and billing** tab opens Stripe's billing portal. The **Hosted AI** tab sets your [monthly AI spend limit](./ai.md#monthly-spend-limit). The **Profile** tab shows the signed-in email.

Signing out of the app does not cancel billing. An AI provider configured with your own key has its own account and [usage terms](./ai.md).

## Open a synced wiki from the dashboard

[tiddly.app/dashboard](https://tiddly.app/dashboard/) lists the wikis you own or that others share with you. Each row shows the wiki name, your role and the last sync.

- **Open in app** opens the wiki's folder in Tiddly on this computer. If the wiki is not on this computer yet, the app says so. Open a folder, then [join the wiki](./sync.md#join-from-the-second-computer) from the Sync panel.
- **Open in web** opens the wiki in the browser. It appears once the owner has a username.

Tiddly stores the wiki name on the server so the dashboard can show it. The wiki content stays end-to-end encrypted.

## Before switching accounts

1. Finish edits. Check pending uploads and make a [local backup](../guides/back-up-wiki.md).
2. Confirm you can recover access from another linked device or your saved recovery key. **Sign out removes this device’s local sync secret key.**
3. Select **Sign out** in the Sync panel. Check that the sign-in prompt returns. Use a separate folder when joining a different account’s collection.

Signing out leaves local files on the computer. To stop future access on another device, use [Unlink](./devices.md#remove-a-lost-device). To take down a public copy, [unpublish it](./publish.md#update-or-remove-a-site).
