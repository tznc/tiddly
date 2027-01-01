# Claimed by the UX session (1 January 2027)

The owner asked this session to fix the two critical sync findings with the recommended option.

| Branch | Findings (results/sync/results.json) |
|---|---|
| `claude/ux-sync-signatures-server` | migration for signed member lists, key signatures and invites |
| `claude/ux-sync-member-list` | signed-membership (critical) |
| `claude/ux-sync-key-signature` | signed-wraps (critical), remember-seen for the key version |
| `claude/ux-sync-signed-invites` | confirm-member: the server cannot make up an accepted invite |

Shared files: `src-tauri/src/sync/session.rs`, `supabase.rs`, `identity.rs`, one new migration. `remove_wiki_member` is not redefined (#1164), `add_accepted_members` is also changed by #995.
