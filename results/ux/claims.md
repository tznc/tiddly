# Claimed by the UX session (1 January 2027)

The owner asked this session to fix the two critical sync findings with the recommended option.

| Branch | Findings (results/sync/results.json) |
|---|---|
| `claude/ux-sync-signatures-server` | migration for signed member lists, key signatures and invites |
| `claude/ux-sync-member-list` | signed-membership (critical) |
| `claude/ux-sync-member-list-check` | signed-membership: clients refuse members the owner did not sign |
| `claude/ux-sync-member-list-publish` | signed-membership: owners sign the list and new keys |
| `claude/ux-sync-member-list-resign` | signed-membership: re-sign when someone leaves |
| `claude/ux-sync-key-signature` | signed-wraps (critical), remember-seen for the key version |
| `claude/ux-sync-ask-before-adding` | confirm-member: the server cannot make up an accepted invite |

Shared files: `src-tauri/src/sync/session.rs`, `supabase.rs`, `identity.rs`, one new migration. `remove_wiki_member` is not redefined (#1164), `add_accepted_members` is also changed by #995.

The owner then asked for the serious open items ("Fix the serious items").

| Branch | Findings |
|---|---|
| `claude/ux-subwiki-delete-safe` | release review: deleting a sub-wiki can erase the whole wiki |
| `claude/ux-sync-enable-atomic` | link-atomic |
| `claude/ux-sync-outside-edits` | outside-edits (both) |
| `claude/ux-sync-same-title`, on top of #1394 | conflict-copies: two devices create the same title |
| `claude/ux-sync-member-limits` | member-rpc-limits (both) |
| `claude/ux-sync-unlink-finishes`, `claude/ux-sync-unlink-session` | unlink-rotation, unlink-identity (the part that needs no new identity) |
| `claude/ux-ai-settle-on-disconnect`, `claude/ux-ai-spend-limit` | ai-billing (both) |
| `claude/ux-tauri-ipc-advisory` | release review: Tauri IPC advisory |

Shared files: `app_core/sync.rs` (#1166, #1179), `sync/local.rs` and `sync/text.rs` (#1394), `supabase/functions/ai-proxy/handler.ts` (#1096 changes its neighbours), `Cargo.lock` (#1052, #1119).
