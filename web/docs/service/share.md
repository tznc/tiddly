---
description: Invite a TiddlyWiki editor or viewer, accept membership, verify safety numbers and withdraw access.
---

# Share a private wiki

Start with a [synced wiki](./sync.md). Share grants access to the collection. If only a subset should be visible, prepare a separate wiki first.

| Role | What the person can do |
| --- | --- |
| Owner | Manage invitations and members, read and edit |
| Editor | Read and contribute changes |
| Viewer | Read the shared wiki. Their changes stay on their device |

## Invite and join

1. **Owner** — Open the wiki and select **Share**. Enter the email address the recipient uses to sign in. Choose **Viewer** for read-only access or **Editor** for contributors, then **Invite**. Tiddly sends no email, so tell the recipient about the invitation yourself.
2. **Recipient** — Open a dedicated folder, sign in to Sync and finish [key setup](./devices.md). Under **Invites**, check the sender and role, then select **Accept**.
3. **Owner** — Reopen **Share** while online so the app can grant the accepted member access to the encrypted wiki. Confirm their name and role in the member list.
4. **Recipient** — Reopen Sync and select the shared wiki when available. Search for a known title to check access.

If the invite reads **Accepted. Not added yet.**, select **Try again**.

If the recipient sees **Accepted** but the wiki is missing, the owner’s app may still need to share the key. Recheck steps 3 and 4 before sending another invite.

## Verify and collaborate

Open **Share → Safety number** for the other person. Compare the numbers in person or on a trusted call. Choose **Mark as verified** only if both match. If the number changed since you opened it, nothing is marked as verified: compare the new number. If they differ, pause sensitive work and confirm the account and device with the person.

If an accepted invitee’s safety number changed since you last trusted it, their invite reads **Not shared: check the safety number**. Other accepted invitees still get access. Select **Safety number** on that invite, confirm the number with the person, then choose **Mark as verified** to share the wiki.

An accepted invite that could not be shared reads **Not shared** with the reason; the others still get access. An invite for someone who is already a member changes nothing, including their role. To change a role, remove the member and invite them again.

Presence indicators show connected peers. An editing notice means another member is working on the same note. Coordinate large changes even when text edits merge. The **Activity** tab helps identify recent edits.

## Withdraw access

Use **Cancel** for a pending invite. For an existing member, choose **Remove** and confirm the name. Invites to their address that they have not accepted are cancelled. The wiki gets a new key for subsequent changes. Previously downloaded data remains with that person. A public copy has its own [unpublish control](./publish.md#update-or-remove-a-site).

[Resolve a missing invitation or access problem](./troubleshoot-sharing.md).
