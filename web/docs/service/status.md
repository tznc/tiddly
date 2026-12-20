---
description: Interpret Tiddly sync status, pending uploads, Free plan limits and plan prompts.
---

# Sync status and plan limits

Open **File → Sync…** on the affected device. Check the account and open wiki first. Pending changes live on that device, so preserve the folder before troubleshooting.

| Message | Meaning and next step |
| --- | --- |
| **Syncing…** | A transfer is in progress. Wait for the result. |
| **Sync is on** | Check the line below. A pending count means some edits still need to upload. |
| **Up to date** | Check the last sync time and then the other device’s status. |
| **Sync paused** with **Offline** | Reconnect. Changes upload when the connection is back. |
| **Waiting for the next free sync** | Check the next time and queue position if shown. **Sync now** cannot override the service limit. |
| **The free plan syncs 2 wikis** | An additional wiki can stay local. Choose **Upgrade** to see the Sync and Pro plans on tiddly.app. |
| **Free sync storage is full** | The free allowance shown in the app is 10 MB across synced wikis. New changes wait locally. |
| **Sync needs a subscription** | Choose **Subscribe** to see the plans on tiddly.app. Notes stay on the device. |

The service counts encrypted changes and assets across wikis you own. The total can differ from the size of your current text files. The free sync panel describes hourly rounds. Use **Sync now** when available to request an update. The service may still queue it. **Manage billing** opens [your account on tiddly.app](./account.md#choose-or-change-a-plan), where you change the plan.

See [account and billing controls](./account.md) before switching accounts. If the wrong wiki appears, compare creation times and account details with the original computer. Avoid creating a second synced wiki as a repair. See [joining an existing wiki](./sync.md#join-from-the-second-computer).

## Sync error reference

Some builds display these codes as words after **Sync stopped**. The desktop client pauses periodic retries for account, subscription, quota, missing key, linking and update requirements. After resolving the cause, request another round with **Sync now** when available.

| Code | Check |
| --- | --- |
| `network` | Reconnect and check the source device’s pending count. |
| `unauthorized` | Confirm the account and complete sign-in if prompted. Before signing out, check [device recovery](./devices.md). |
| `keys_exist` | Use the existing account’s linking or recovery flow. |
| `keys_missing` | Check for a trusted device or saved recovery key. |
| `not_linked` | Check the open folder and its [wiki selection](./sync.md#join-from-the-second-computer). |
| `rate_limited` | Wait for the next permitted round. |
| `payment_required`, `wiki_limit`, `quota_exceeded` | Match the notice to the plan table above. Keep pending local changes backed up. |
| `update_required` | Back up the folder, update the client and check again. |
| `stale_key` | Check for recent membership or device changes and confirm current access with the owner. |
| `identity_changed`, `key_log_mismatch` | Pause sensitive work. Check [member identities](./troubleshoot-sharing.md) and linked devices. Seek support if the warning persists. |
| `corrupt`, `local` | Preserve both copies and the exact message. Check available disk space and folder access before retrying. Avoid overwriting a known-good copy. |

See [find a missing update](./troubleshoot-sync.md) for a two-device check.
