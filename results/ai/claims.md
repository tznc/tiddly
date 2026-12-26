# AI Agents: who builds what

All high and medium findings of `results.json`. Files without a folder are in `src/wiki/plugins/tiddly-ai/` or `src-tauri/src/`.

| Branch | Base | Files |
|---|---|---|
| `claude/ai-resume-id` | main | ai.rs (ai_run) |
| `claude/ai-stop-tree` | main | ai.rs (spawn, cancel) |
| `claude/ai-agent-undo` | main | app_core/sync.rs (record_edits), history, trash; see #812 to #814 |
| `claude/ai-cut-off-answers` | main | ai_http.rs |
| `claude/ai-settings-keys` | main | AiSettings.tsx, ai_keys.rs |
| `claude/ai-plugin-ask` | main | usePluginTools.tsx |
| `claude/ai-task-cards` | main | coordinator.ts, board.tsx |
| `claude/ai-task-stop` | `claude/ai-task-cards` | agent-store.ts, coordinator.ts, board.tsx |
| `claude/ai-task-start` | `claude/ai-task-stop` | ai_tools.rs, coordinator.ts, board.tsx, tiddly-shell.tsx (watchAgentBoard) |
| `claude/ai-task-questions` | `claude/ai-task-start` | coordinator.ts, board.tsx, agent-dock.tsx |
| `claude/ai-task-controls` | `claude/ai-task-questions` | board.tsx, orchestrator.ts |
| `claude/ai-actions-safe` | main | actions.ts, actions-menu.tsx, tiddly-shell.tsx (AiActionsWidget) |
| `claude/ai-actions-review` | `claude/ai-actions-safe` | actions-menu.tsx, tiddly-shell.tsx (AiActionsWidget) |
| `claude/ai-actions-provider` | `claude/ai-actions-review` | client.ts, ai.rs, ai_codex.rs |
| `claude/ai-chat-ids` | main | agent-store.ts |
| `claude/ai-keep-answer` | main | agent-store.ts |
| `claude/ai-chat-history` | main | agent-store.ts, orchestrator.ts, tiddly-shell.tsx (getAgentStore) |
| `claude/ai-chat-persist` | `claude/ai-chat-history` | the same |
| `claude/ai-chat-limits` | `claude/ai-chat-history` | agent-store.ts, agent-dock.tsx |
| `claude/ai-tool-list` | main | agent-store.ts, agent-dock.tsx |
| `claude/ai-note-window` | main | tiddly-shell.tsx (watchAgentBoard) |
| `claude/ai-web-notice` | `claude/ai-note-window` | tiddly-shell.tsx, agent-dock.tsx, AiSettings.tsx |
| `claude/ai-dock-layout` | main | agent-dock.tsx |
| `claude/ai-dock-setup` | `claude/ai-dock-layout` | agent-dock.tsx, web/docs/service/ai.md |
| `claude/ai-dock-attention` | `claude/ai-dock-setup` | agent-dock.tsx |
| `claude/ai-agent-prompts` | main | orchestrator.ts, agent-dock.tsx, tiddly-shell.tsx (getAgentStore) |
| `claude/ai-wiki-folder-hooks` | main | ai.rs (claude_args), ai_codex.rs (codex_args); replaces claude/fix-ai-wiki-folder-hooks |

Shared with other sessions: `app_core/sync.rs` (`ai-agent-undo`, small, rebased on #814 if they meet), `template-src/tiddly-shell.tsx` (only the AI functions: `getAgentStore`, `watchAgentBoard`, `AiActionsWidget`), `src/usePluginTools.tsx`.

Not taken: the 40 low findings.
